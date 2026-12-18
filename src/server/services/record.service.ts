import { z } from "zod";
import { isUniqueConstraintError, type Page, type PageRequest, type RecordFilter, type StoreRepositories } from "@/db/store.interface";
import { assertTransition, canTransition, restoredStatus } from "@/domain/recordStateMachine";
import { RECORD_STATUSES, type RecordStatus, type StarterRecord } from "@/domain/types";
import { CsvParseError, parseCsv, toCsv } from "@/lib/csv";
import { AppError, ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import type { JsonObject, JsonValue } from "@/lib/json";
import { MAX_INT32, parseWholeAmount } from "@/lib/money";
import type { ServiceDeps } from "../deps";
import { assertEntitlement } from "../entitlements/entitlements";
import { actorUserId, assertPermission, type TenantContext } from "../tenancy/context";
import { appendAudit } from "./audit.service";
import { emitWebhookEvent } from "./outbox.service";

export const MAX_IMPORT_ROWS = 1_000;
export const MAX_BULK_IDS = 200;
const EXPORT_LIMIT = 25_000;

const code = z
  .string()
  .trim()
  .min(1, "Enter a code.")
  .max(40, "Use 40 characters or fewer.")
  .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/, "Use letters, numbers, dots, dashes, slashes, or underscores.")
  .toUpperCase();
const title = z.string().trim().min(1, "Enter a title.").max(160, "Use 160 characters or fewer.");
const summary = z.string().trim().max(2_000, "Use 2,000 characters or fewer.").nullable();
const amountKes = z
  .int("Use a whole number of shillings.")
  .min(0, "Use zero or more.")
  .max(MAX_INT32, "That amount is too large.")
  .nullable();
const tags = z
  .array(z.string().trim().toLowerCase().min(1).max(32))
  .max(20, "Use 20 tags or fewer.")
  .transform((values) => [...new Set(values)]);
const jsonValue: z.ZodType<JsonValue> = z.json();
const metadata = z
  .record(z.string().max(64), jsonValue)
  .refine((value) => JSON.stringify(value).length <= 8_192, { error: "Metadata is limited to 8 KB." });

export const createRecordSchema = z
  .object({
    code,
    title,
    status: z.enum(["DRAFT", "ACTIVE"]).default("DRAFT"),
    summary: summary.default(null),
    amountKes: amountKes.default(null),
    tags: tags.default([]),
    metadata: metadata.default({}),
  })
  .strict();
export type CreateRecordInput = z.output<typeof createRecordSchema>;

export const updateRecordSchema = z
  .object({ code, title, status: z.enum(RECORD_STATUSES), summary, amountKes, tags, metadata })
  .partial()
  .strict()
  .refine((value) => Object.keys(value).length > 0, { error: "Send at least one field to change." });
export type UpdateRecordInput = z.output<typeof updateRecordSchema>;

export const bulkActionSchema = z
  .object({
    ids: z.array(z.string().min(1).max(64)).min(1).max(MAX_BULK_IDS).transform((ids) => [...new Set(ids)]),
    action: z.enum(["activate", "draft", "archive", "restore"]),
  })
  .strict();

export const recordFilterSchema = z.object({
  search: z.string().trim().max(120).optional().transform((value) => value || undefined),
  status: z.enum(RECORD_STATUSES).optional(),
  tag: z.string().trim().toLowerCase().max(32).optional().transform((value) => value || undefined),
  archived: z.enum(["exclude", "only", "include"]).default("exclude"),
});

export interface RecordView {
  id: string;
  code: string;
  title: string;
  status: RecordStatus;
  summary: string | null;
  amountKes: number | null;
  tags: string[];
  metadata: JsonValue;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export function toRecordView(row: StarterRecord): RecordView {
  return {
    id: row.id,
    code: row.code,
    title: row.title,
    status: row.status,
    summary: row.summary,
    amountKes: row.amountKes,
    tags: row.tags,
    metadata: row.metadata,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export interface ImportRowError {
  line: number;
  field: string;
  message: string;
}
export interface ImportResult {
  dryRun: boolean;
  totalRows: number;
  created: number;
  errors: ImportRowError[];
  /** A CSV of the rejected rows, ready to fix and upload again. Null when nothing failed. */
  errorReportCsv: string | null;
}
export interface BulkResult {
  updated: number;
  skipped: Array<{ id: string; reason: string }>;
}

const IMPORT_COLUMNS = ["code", "title", "status", "summary", "amountKes", "tags"] as const;
type ImportColumn = (typeof IMPORT_COLUMNS)[number];

/** Undoes the apostrophe our own export adds, so export -> import round-trips. */
const stripFormulaGuard = (cell: string) => (/^'\s*[=+\-@\t\r]/.test(cell) ? cell.slice(1) : cell);

const duplicateCode = (value: string) =>
  new ConflictError("DUPLICATE_CODE", `The code ${value} is already used in this workspace.`, { field: "code" });

export function createRecordService(deps: ServiceDeps) {
  const { store, now } = deps;

  const liveCheck = (tx: StoreRepositories, ctx: TenantContext, adding: number) =>
    assertEntitlement(tx, ctx.organizationId, "maxActiveRecords", { now: now(), adding });

  async function archiveRow(tx: StoreRepositories, ctx: TenantContext, row: StarterRecord): Promise<StarterRecord> {
    assertTransition(row.status, "ARCHIVED");
    const updated = await tx.records.update(ctx.organizationId, row.id, {
      status: "ARCHIVED",
      archivedAt: now(),
      updatedById: actorUserId(ctx),
    });
    if (!updated) throw new NotFoundError("Record");
    await appendAudit(tx, ctx, {
      action: "record.archived",
      targetType: "StarterRecord",
      targetId: row.id,
      before: { code: row.code, status: row.status },
      after: { status: updated.status, archivedAt: updated.archivedAt },
    });
    await emitWebhookEvent(deps, tx, ctx.organizationId, "record.archived", toRecordView(updated));
    return updated;
  }

  async function restoreRow(tx: StoreRepositories, ctx: TenantContext, row: StarterRecord): Promise<StarterRecord> {
    const status = restoredStatus(row.status);
    const updated = await tx.records.update(ctx.organizationId, row.id, {
      status,
      archivedAt: null,
      updatedById: actorUserId(ctx),
    });
    if (!updated) throw new NotFoundError("Record");
    await appendAudit(tx, ctx, {
      action: "record.restored",
      targetType: "StarterRecord",
      targetId: row.id,
      before: { code: row.code, status: row.status, archivedAt: row.archivedAt },
      after: { status: updated.status, archivedAt: null },
    });
    await emitWebhookEvent(deps, tx, ctx.organizationId, "record.restored", toRecordView(updated));
    return updated;
  }

  return {
    async list(ctx: TenantContext, filter: RecordFilter, page: PageRequest): Promise<Page<StarterRecord>> {
      assertPermission(ctx, "records:read");
      return store.records.list(ctx.organizationId, filter, page);
    },

    async stats(ctx: TenantContext): Promise<Record<RecordStatus, number>> {
      assertPermission(ctx, "records:read");
      return store.records.countByStatus(ctx.organizationId);
    },

    async listTags(ctx: TenantContext): Promise<string[]> {
      assertPermission(ctx, "records:read");
      return store.records.listTags(ctx.organizationId, 100);
    },

    async get(ctx: TenantContext, id: string): Promise<StarterRecord> {
      assertPermission(ctx, "records:read");
      const row = await store.records.findById(ctx.organizationId, id);
      if (!row) throw new NotFoundError("Record");
      return row;
    },

    /** Pass `tx` to join a larger transaction, as idempotent POSTs do. */
    async create(ctx: TenantContext, input: CreateRecordInput, outer?: StoreRepositories): Promise<StarterRecord> {
      assertPermission(ctx, "records:create");
      const work = async (tx: StoreRepositories) => {
        await tx.organizations.lockForUpdate(ctx.organizationId);
        await liveCheck(tx, ctx, 1);
        const userId = actorUserId(ctx);
        const row = await tx.records.create({
          ...input,
          organizationId: ctx.organizationId,
          createdById: userId,
          updatedById: userId,
          archivedAt: null,
        });
        await appendAudit(tx, ctx, {
          action: "record.created",
          targetType: "StarterRecord",
          targetId: row.id,
          after: toRecordView(row),
        });
        await emitWebhookEvent(deps, tx, ctx.organizationId, "record.created", toRecordView(row));
        return row;
      };
      try {
        return await (outer ? work(outer) : store.transaction(work));
      } catch (error) {
        if (isUniqueConstraintError(error)) throw duplicateCode(input.code);
        throw error;
      }
    },

    async update(ctx: TenantContext, id: string, input: UpdateRecordInput): Promise<StarterRecord> {
      assertPermission(ctx, "records:update");
      // Archiving through PATCH is still a delete, so it needs the delete permission.
      if (input.status === "ARCHIVED") assertPermission(ctx, "records:delete");
      try {
        return await store.transaction(async (tx) => {
          const row = await tx.records.findByIdForUpdate(ctx.organizationId, id);
          if (!row) throw new NotFoundError("Record");
          const { status, ...fields } = input;
          if (row.status === "ARCHIVED") assertTransition(row.status, status ?? "DRAFT");
          const target = status !== undefined && status !== row.status ? status : undefined;
          if (target) assertTransition(row.status, target);

          const updated = await tx.records.update(ctx.organizationId, id, {
            ...fields,
            ...(target ? { status: target, archivedAt: target === "ARCHIVED" ? now() : null } : {}),
            updatedById: actorUserId(ctx),
          });
          if (!updated) throw new NotFoundError("Record");
          const changed = (Object.keys(input) as Array<keyof UpdateRecordInput>).filter(
            (key) => JSON.stringify(row[key]) !== JSON.stringify(updated[key]),
          );
          if (changed.length > 0) {
            const pick = (source: StarterRecord) => Object.fromEntries(changed.map((key) => [key, source[key]]));
            await appendAudit(tx, ctx, {
              action: target === "ARCHIVED" ? "record.archived" : "record.updated",
              targetType: "StarterRecord",
              targetId: id,
              before: pick(row),
              after: pick(updated),
            });
            await emitWebhookEvent(
              deps,
              tx,
              ctx.organizationId,
              target === "ARCHIVED" ? "record.archived" : "record.updated",
              toRecordView(updated),
            );
          }
          return updated;
        });
      } catch (error) {
        if (isUniqueConstraintError(error)) throw duplicateCode(input.code ?? "");
        throw error;
      }
    },

    /** Soft delete. The row stays and can be restored. */
    async archive(ctx: TenantContext, id: string): Promise<StarterRecord> {
      assertPermission(ctx, "records:delete");
      return store.transaction(async (tx) => {
        const row = await tx.records.findByIdForUpdate(ctx.organizationId, id);
        if (!row) throw new NotFoundError("Record");
        return archiveRow(tx, ctx, row);
      });
    },

    async restore(ctx: TenantContext, id: string): Promise<StarterRecord> {
      assertPermission(ctx, "records:restore");
      return store.transaction(async (tx) => {
        await tx.organizations.lockForUpdate(ctx.organizationId);
        const row = await tx.records.findByIdForUpdate(ctx.organizationId, id);
        if (!row) throw new NotFoundError("Record");
        restoredStatus(row.status);
        await liveCheck(tx, ctx, 1);
        return restoreRow(tx, ctx, row);
      });
    },

    /** Applies to every row that can make the move and reports the rest. */
    async bulk(ctx: TenantContext, input: z.output<typeof bulkActionSchema>): Promise<BulkResult> {
      const permission = { archive: "records:delete", restore: "records:restore", activate: "records:update", draft: "records:update" } as const;
      assertPermission(ctx, permission[input.action]);
      return store.transaction(async (tx) => {
        await tx.organizations.lockForUpdate(ctx.organizationId);
        const result: BulkResult = { updated: 0, skipped: [] };
        // Sorted so two overlapping bulk calls take row locks in the same order.
        for (const id of [...input.ids].sort()) {
          const row = await tx.records.findByIdForUpdate(ctx.organizationId, id);
          if (!row) {
            result.skipped.push({ id, reason: "Not found" });
            continue;
          }
          if (input.action === "restore") {
            if (row.status !== "ARCHIVED") {
              result.skipped.push({ id, reason: `${row.code} is not archived` });
              continue;
            }
            await liveCheck(tx, ctx, 1);
            await restoreRow(tx, ctx, row);
          } else if (input.action === "archive") {
            if (!canTransition(row.status, "ARCHIVED")) {
              result.skipped.push({ id, reason: `${row.code} is already archived` });
              continue;
            }
            await archiveRow(tx, ctx, row);
          } else {
            const target: RecordStatus = input.action === "activate" ? "ACTIVE" : "DRAFT";
            if (!canTransition(row.status, target)) {
              result.skipped.push({ id, reason: `${row.code} cannot move from ${row.status} to ${target}` });
              continue;
            }
            const updated = await tx.records.update(ctx.organizationId, id, {
              status: target,
              updatedById: actorUserId(ctx),
            });
            if (!updated) throw new NotFoundError("Record");
            await appendAudit(tx, ctx, {
              action: "record.updated",
              targetType: "StarterRecord",
              targetId: id,
              before: { status: row.status },
              after: { status: target },
            });
            await emitWebhookEvent(deps, tx, ctx.organizationId, "record.updated", toRecordView(updated));
          }
          result.updated += 1;
        }
        return result;
      });
    },

    /**
     * All or nothing: one bad row means nothing is written, and the response carries a
     * per-row report plus a CSV of the rejected rows to fix and re-upload.
     */
    async importCsv(ctx: TenantContext, text: string, options: { dryRun?: boolean } = {}): Promise<ImportResult> {
      assertPermission(ctx, "records:import");
      await assertEntitlement(store, ctx.organizationId, "csvImportExport", { now: now() });

      let rows;
      try {
        rows = parseCsv(text);
      } catch (error) {
        if (error instanceof CsvParseError)
          throw new ValidationError(`This is not a valid CSV file: ${error.message} (line ${error.line}).`, {
            line: error.line,
          });
        throw error;
      }
      const header = rows[0]?.cells.map((cell) => cell.trim()) ?? [];
      const lookup = new Map(IMPORT_COLUMNS.map((column) => [column.toLowerCase(), column]));
      const columns = header.map((name) => lookup.get(name.toLowerCase()) ?? null);
      const missing = (["code", "title"] as const).filter((column) => !columns.includes(column));
      if (missing.length > 0)
        throw new ValidationError(`The header row needs these columns: ${missing.join(", ")}.`, {
          missing: [...missing],
          supported: [...IMPORT_COLUMNS],
        });
      const body = rows.slice(1);
      if (body.length === 0) throw new ValidationError("The file has a header but no rows.");
      if (body.length > MAX_IMPORT_ROWS)
        throw new ValidationError(`Import at most ${MAX_IMPORT_ROWS} rows at a time; this file has ${body.length}.`);

      const errors: ImportRowError[] = [];
      const valid: Array<{ line: number; input: CreateRecordInput }> = [];
      const firstLineByCode = new Map<string, number>();
      for (const { line, cells } of body) {
        if (cells.length > header.length) {
          errors.push({ line, field: "row", message: `Expected ${header.length} columns, found ${cells.length}.` });
          continue;
        }
        const raw: Partial<Record<ImportColumn, string>> = {};
        columns.forEach((column, index) => {
          if (column) raw[column] = stripFormulaGuard(cells[index] ?? "").trim();
        });
        const amount = raw.amountKes ? parseWholeAmount(raw.amountKes) : null;
        const badAmount = Boolean(raw.amountKes) && amount === null;
        if (badAmount)
          errors.push({ line, field: "amountKes", message: "Use a whole number of shillings, such as 2500." });
        const parsed = createRecordSchema.safeParse({
          code: raw.code ?? "",
          title: raw.title ?? "",
          status: raw.status ? raw.status.toUpperCase() : "DRAFT",
          summary: raw.summary || null,
          amountKes: amount,
          tags: (raw.tags ?? "").split(/[;|]/).map((tag) => tag.trim()).filter(Boolean),
        });
        if (!parsed.success) {
          // One message per field is enough to fix the row.
          const byField = new Map(parsed.error.issues.map((issue) => [String(issue.path[0] ?? "row"), issue.message]).reverse() as Array<[string, string]>);
          for (const [field, message] of byField) errors.push({ line, field, message });
        }
        if (!parsed.success || badAmount) continue;
        const earlier = firstLineByCode.get(parsed.data.code);
        if (earlier !== undefined) {
          errors.push({ line, field: "code", message: `Duplicate of line ${earlier} in this file.` });
          continue;
        }
        firstLineByCode.set(parsed.data.code, line);
        valid.push({ line, input: parsed.data });
      }

      const report = (created: number): ImportResult => {
        errors.sort((a, b) => a.line - b.line);
        const messages = new Map<number, string[]>();
        for (const error of errors)
          messages.set(error.line, [...(messages.get(error.line) ?? []), `${error.field}: ${error.message}`]);
        return {
          dryRun: options.dryRun ?? false,
          totalRows: body.length,
          created,
          errors,
          errorReportCsv:
            errors.length === 0
              ? null
              : toCsv(
                  [...header, "line", "error"],
                  body
                    .filter((row) => messages.has(row.line))
                    .map((row) => [
                      ...header.map((_, index) => row.cells[index] ?? ""),
                      row.line,
                      (messages.get(row.line) ?? []).join(" "),
                    ]),
                ),
        };
      };

      try {
        return await store.transaction(async (tx) => {
          await tx.organizations.lockForUpdate(ctx.organizationId);
          const taken = new Set(
            await tx.records.findExistingCodes(ctx.organizationId, valid.map((row) => row.input.code)),
          );
          for (const row of valid)
            if (taken.has(row.input.code))
              errors.push({ line: row.line, field: "code", message: "Already used in this workspace." });
          if (errors.length > 0) return report(0);
          await liveCheck(tx, ctx, valid.length);
          if (options.dryRun) return report(0);

          const userId = actorUserId(ctx);
          const created = await tx.records.createMany(
            valid.map(({ input }) => ({
              ...input,
              organizationId: ctx.organizationId,
              createdById: userId,
              updatedById: userId,
              archivedAt: null,
            })),
          );
          await appendAudit(tx, ctx, {
            action: "records.imported",
            targetType: "StarterRecord",
            targetId: null,
            after: { count: created.length, codes: created.slice(0, 50).map((row) => row.code) },
          });
          for (const row of created)
            await emitWebhookEvent(deps, tx, ctx.organizationId, "record.created", toRecordView(row));
          return report(created.length);
        });
      } catch (error) {
        if (isUniqueConstraintError(error))
          throw new ConflictError("DUPLICATE_CODE", "A code in this file was taken while importing. Try again.");
        throw error;
      }
    },

    async exportCsv(ctx: TenantContext, filter: RecordFilter): Promise<string> {
      assertPermission(ctx, "records:export");
      await assertEntitlement(store, ctx.organizationId, "csvImportExport", { now: now() });
      const { items, total } = await store.records.list(ctx.organizationId, filter, { page: 1, pageSize: EXPORT_LIMIT });
      if (total > EXPORT_LIMIT)
        throw new AppError(413, "EXPORT_TOO_LARGE", `Narrow the filter to ${EXPORT_LIMIT} rows or fewer.`, { total });
      const details: JsonObject = { rows: items.length, archived: filter.archived ?? "exclude" };
      await appendAudit(store, ctx, {
        action: "records.exported",
        targetType: "StarterRecord",
        targetId: null,
        after: details,
      });
      return toCsv(
        [...IMPORT_COLUMNS, "createdAt", "updatedAt"],
        items.map((row) => [
          row.code,
          row.title,
          row.status,
          row.summary,
          row.amountKes,
          row.tags.join(";"),
          row.createdAt,
          row.updatedAt,
        ]),
      );
    },
  };
}
export type RecordService = ReturnType<typeof createRecordService>;
