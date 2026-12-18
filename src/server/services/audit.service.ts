import type { AuditFilter, Page, PageRequest, StoreRepositories } from "@/db/store.interface";
import type { AuditLog } from "@/domain/types";
import { toCsv } from "@/lib/csv";
import { isJsonObject, toJsonValue, type JsonObject } from "@/lib/json";
import { redact } from "@/lib/redact";
import type { ServiceDeps } from "../deps";
import { assertEntitlement, loadEntitlements } from "../entitlements/entitlements";
import { assertPermission, type TenantContext } from "../tenancy/context";

export interface AuditEntry {
  action: string;
  targetType: string;
  targetId: string | null;
  before?: object | null;
  after?: object | null;
}

function snapshot(value: object | null | undefined): JsonObject | null {
  if (!value) return null;
  const clean = toJsonValue(redact(value));
  return isJsonObject(clean) ? clean : null;
}

/** Writes inside the caller's transaction, so a change and its audit row commit together. */
export async function appendAudit(tx: StoreRepositories, ctx: TenantContext, entry: AuditEntry): Promise<void> {
  await tx.auditLogs.append({
    organizationId: ctx.organizationId,
    actorUserId: ctx.actor.type === "user" ? ctx.actor.userId : null,
    actorApiKeyId: ctx.actor.type === "apiKey" ? ctx.actor.apiKeyId : null,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId,
    beforeJson: snapshot(entry.before),
    afterJson: snapshot(entry.after),
    requestId: ctx.meta.requestId,
    ipAddress: ctx.meta.ipAddress,
  });
}

export interface AuditLogView extends AuditLog {
  actorLabel: string;
}

const EXPORT_LIMIT = 10_000;
const DAY_MS = 86_400_000;

export function createAuditService({ store, now }: ServiceDeps) {
  /** Retention is enforced on read: rows older than the plan allows are not served. */
  async function withinRetention(organizationId: string, filter: AuditFilter): Promise<AuditFilter> {
    const { plan } = await loadEntitlements(store, organizationId, now());
    if (plan.auditRetentionDays === null) return filter;
    const oldest = new Date(now().getTime() - plan.auditRetentionDays * DAY_MS);
    return { ...filter, from: filter.from && filter.from > oldest ? filter.from : oldest };
  }

  async function label(organizationId: string, rows: AuditLog[]): Promise<AuditLogView[]> {
    const userIds = [...new Set(rows.flatMap((row) => (row.actorUserId ? [row.actorUserId] : [])))];
    const users = new Map((await store.users.findManyByIds(userIds)).map((user) => [user.id, user.name]));
    const keys = rows.some((row) => row.actorApiKeyId)
      ? new Map((await store.apiKeys.list(organizationId)).map((key) => [key.id, key.name]))
      : new Map<string, string>();
    return rows.map((row) => ({
      ...row,
      actorLabel: row.actorUserId
        ? (users.get(row.actorUserId) ?? "Deleted user")
        : row.actorApiKeyId
          ? `API key: ${keys.get(row.actorApiKeyId) ?? "deleted"}`
          : "System",
    }));
  }

  return {
    async list(ctx: TenantContext, filter: AuditFilter, page: PageRequest): Promise<Page<AuditLogView>> {
      assertPermission(ctx, "audit:read");
      const scoped = await withinRetention(ctx.organizationId, filter);
      const result = await store.auditLogs.list(ctx.organizationId, scoped, page);
      return { total: result.total, items: await label(ctx.organizationId, result.items) };
    },

    async listActions(ctx: TenantContext): Promise<string[]> {
      assertPermission(ctx, "audit:read");
      return store.auditLogs.listActions(ctx.organizationId);
    },

    async exportCsv(ctx: TenantContext, filter: AuditFilter): Promise<string> {
      assertPermission(ctx, "audit:export");
      await assertEntitlement(store, ctx.organizationId, "csvImportExport", { now: now() });
      const scoped = await withinRetention(ctx.organizationId, filter);
      const { items } = await store.auditLogs.list(ctx.organizationId, scoped, { page: 1, pageSize: EXPORT_LIMIT });
      const rows = await label(ctx.organizationId, items);
      await appendAudit(store, ctx, {
        action: "audit.exported",
        targetType: "AuditLog",
        targetId: null,
        after: { rows: rows.length },
      });
      return toCsv(
        ["createdAt", "actor", "action", "targetType", "targetId", "before", "after", "requestId", "ipAddress"],
        rows.map((row) => [
          row.createdAt,
          row.actorLabel,
          row.action,
          row.targetType,
          row.targetId,
          row.beforeJson ? JSON.stringify(row.beforeJson) : null,
          row.afterJson ? JSON.stringify(row.afterJson) : null,
          row.requestId,
          row.ipAddress,
        ]),
      );
    },
  };
}
export type AuditService = ReturnType<typeof createAuditService>;
