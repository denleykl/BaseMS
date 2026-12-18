import type { Invitation, OutboxEvent, RecordStatus, StarterRecord } from "@/domain/types";
import { Prisma } from "@/generated/prisma/client/client";
import { newId } from "@/lib/crypto";
import type { JsonObject, JsonValue } from "@/lib/json";
import {
  ForeignKeyError,
  TransactionConflictError,
  UniqueConstraintError,
  type AuditFilter,
  type Insert,
  type PageRequest,
  type Patch,
  type RecordFilter,
  type Store,
  type StoreRepositories,
} from "../store.interface";
import type { PrismaClient } from "./client";

type Db = Prisma.TransactionClient;

const newestFirst = [{ createdAt: "desc" }, { id: "desc" }] satisfies Array<
  Partial<Record<"createdAt" | "id", "asc" | "desc">>
>;
const oldestFirst = [{ createdAt: "asc" }, { id: "asc" }] satisfies Array<
  Partial<Record<"createdAt" | "id", "asc" | "desc">>
>;
const paging = ({ page, pageSize }: PageRequest) => ({ skip: (page - 1) * pageSize, take: pageSize });
const withId = <T extends { id?: string }>(data: T): T & { id: string } => ({ ...data, id: data.id ?? newId() });
const memberUser = { user: { select: { id: true, name: true, email: true, emailVerified: true } } } as const;

/** Json columns that are NOT NULL: a JSON null is stored as the literal 'null'. */
function json(value: JsonValue): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  return value === null ? Prisma.JsonNull : (value as Prisma.InputJsonValue);
}
/** Nullable Json columns: null means SQL NULL. */
function nullableJson(value: JsonObject | null): Prisma.InputJsonValue | typeof Prisma.DbNull {
  return value === null ? Prisma.DbNull : (value as Prisma.InputJsonValue);
}
const asJson = (value: Prisma.JsonValue): JsonValue => value as JsonValue;
const asObject = (value: Prisma.JsonValue | null): JsonObject | null => value as JsonObject | null;

/** The pg adapter reports the index name, which Prisma builds as Table_field_field_key. */
function constraintFields(error: Prisma.PrismaClientKnownRequestError, table: string): string[] {
  const cause = error.meta?.driverAdapterError;
  if (!(cause instanceof Error) || !("cause" in cause)) return [];
  const constraint = (cause.cause as { constraint?: { index?: unknown; fields?: unknown } } | undefined)?.constraint;
  if (Array.isArray(constraint?.fields)) return constraint.fields.map((field) => String(field).replaceAll('"', ""));
  if (typeof constraint?.index !== "string") return [];
  if (constraint.index === `${table}_pkey`) return ["id"];
  return constraint.index.slice(table.length + 1).replace(/_key$/, "").split("_");
}

/** Keeps Prisma's error classes from leaking past this file. */
function translateError(error: unknown): unknown {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return error;
  const table = String(error.meta?.modelName ?? "unknown");
  if (error.code === "P2002") return new UniqueConstraintError(table, constraintFields(error, table));
  if (error.code === "P2003") return new ForeignKeyError(table);
  if (error.code === "P2034") return new TransactionConflictError();
  return error;
}

/** Updates through a unique-plus-condition filter; returns null instead of throwing on no match. */
async function firstOrNull<T>(rows: Promise<T[]>): Promise<T | null> {
  return (await rows)[0] ?? null;
}

function recordWhere(organizationId: string, filter: RecordFilter): Prisma.StarterRecordWhereInput {
  const search = filter.search?.trim();
  const archived = filter.archived ?? "exclude";
  return {
    organizationId,
    ...(archived === "include" ? {} : { archivedAt: archived === "only" ? { not: null } : null }),
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.tag ? { tags: { has: filter.tag } } : {}),
    ...(search
      ? {
          OR: [
            { code: { contains: search, mode: "insensitive" } },
            { title: { contains: search, mode: "insensitive" } },
            { summary: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
  };
}

function auditWhere(organizationId: string, filter: AuditFilter): Prisma.AuditLogWhereInput {
  return {
    organizationId,
    ...(filter.action ? { action: filter.action } : {}),
    ...(filter.targetType ? { targetType: filter.targetType } : {}),
    ...(filter.actorUserId ? { actorUserId: filter.actorUserId } : {}),
    ...(filter.from || filter.to
      ? { createdAt: { ...(filter.from ? { gte: filter.from } : {}), ...(filter.to ? { lte: filter.to } : {}) } }
      : {}),
  };
}

type RecordRow = Prisma.StarterRecordGetPayload<Record<string, never>>;
const toRecord = (row: RecordRow): StarterRecord => ({ ...row, metadata: asJson(row.metadata) });
const recordData = (data: Insert<StarterRecord>) => ({ ...withId(data), metadata: json(data.metadata) });
type OutboxRow = Prisma.OutboxEventGetPayload<Record<string, never>>;
const toOutbox = (row: OutboxRow): OutboxEvent => ({ ...row, payloadJson: asJson(row.payloadJson) });

function outboxPatch(patch: Patch<OutboxEvent>): Prisma.OutboxEventUncheckedUpdateManyInput {
  const { payloadJson, ...rest } = patch;
  return { ...rest, ...(payloadJson === undefined ? {} : { payloadJson: json(payloadJson) }) };
}

function createRepositories(db: Db): StoreRepositories {
  return {
    users: {
      findById: (id) => db.user.findUnique({ where: { id } }),
      findByEmail: (email) => db.user.findUnique({ where: { email } }),
      findManyByIds: (ids) => db.user.findMany({ where: { id: { in: ids } } }),
      create: (data) => db.user.create({ data: withId(data) }),
      update: (id, patch) => firstOrNull(db.user.updateManyAndReturn({ where: { id }, data: patch })),
    },
    accounts: {
      create: (data) => db.account.create({ data: withId(data) }),
      findCredential: (userId) => db.account.findFirst({ where: { userId, providerId: "credential" } }),
      setPassword: async (userId, password) =>
        (await db.account.updateMany({ where: { userId, providerId: "credential" }, data: { password } })).count > 0,
    },
    sessions: {
      create: (data) => db.session.create({ data: withId(data) }),
      findByToken: (token) => db.session.findUnique({ where: { token } }),
      listActiveForUser: (userId, now) =>
        db.session.findMany({ where: { userId, expiresAt: { gt: now } }, orderBy: newestFirst }),
      setActiveOrganization: async (id, userId, activeOrganizationId) =>
        (await db.session.updateMany({ where: { id, userId }, data: { activeOrganizationId } })).count > 0,
      extend: async (id, expiresAt) => {
        await db.session.updateMany({ where: { id }, data: { expiresAt } });
      },
      deleteForUser: async (userId, id) => (await db.session.deleteMany({ where: { id, userId } })).count > 0,
      deleteOthersForUser: async (userId, keep) =>
        (await db.session.deleteMany({ where: { userId, ...(keep ? { id: { not: keep } } : {}) } })).count,
      clearActiveOrganization: async (organizationId, userId) =>
        (
          await db.session.updateMany({
            where: { activeOrganizationId: organizationId, ...(userId ? { userId } : {}) },
            data: { activeOrganizationId: null },
          })
        ).count,
    },
    verifications: {
      create: (data) => db.verification.create({ data: withId(data) }),
      deleteByIdentifierAndValue: async (identifier, value) =>
        (await db.verification.deleteMany({ where: { identifier: { startsWith: `${identifier}:` }, value } })).count,
      consume: async (identifier, now) => {
        const rows = await db.$queryRaw<Array<{ id: string; identifier: string; value: string; expiresAt: Date; createdAt: Date; updatedAt: Date }>>`
          DELETE FROM "Verification" WHERE "identifier" = ${identifier}
          RETURNING "id", "identifier", "value", "expiresAt", "createdAt", "updatedAt"`;
        const row = rows[0];
        return row && row.expiresAt > now ? row : null;
      },
    },
    organizations: {
      create: (data) => db.organization.create({ data: withId(data) }),
      findById: (id) => db.organization.findUnique({ where: { id } }),
      findBySlug: (slug) => db.organization.findUnique({ where: { slug } }),
      update: (id, patch) => firstOrNull(db.organization.updateManyAndReturn({ where: { id }, data: patch })),
      lockForUpdate: async (id) => {
        await db.$queryRaw`SELECT 1 FROM "Organization" WHERE "id" = ${id} FOR UPDATE`;
        return db.organization.findUnique({ where: { id } });
      },
    },
    members: {
      create: (data) => db.organizationMember.create({ data: withId(data) }),
      findById: (organizationId, id) =>
        db.organizationMember.findFirst({ where: { organizationId, id }, include: memberUser }),
      findByUser: (organizationId, userId) => db.organizationMember.findFirst({ where: { organizationId, userId } }),
      list: (organizationId) =>
        db.organizationMember.findMany({ where: { organizationId }, include: memberUser, orderBy: oldestFirst }),
      listForUser: (userId) =>
        db.organizationMember.findMany({
          where: { userId, organization: { archivedAt: null } },
          include: { organization: true },
          orderBy: oldestFirst,
        }),
      count: (organizationId, role) =>
        db.organizationMember.count({ where: { organizationId, ...(role ? { role } : {}) } }),
      updateRole: (organizationId, id, role) =>
        firstOrNull(db.organizationMember.updateManyAndReturn({ where: { organizationId, id }, data: { role } })),
      delete: async (organizationId, id) =>
        (await db.organizationMember.deleteMany({ where: { organizationId, id } })).count > 0,
    },
    invitations: {
      create: (data) => db.invitation.create({ data: withId(data) }),
      findById: (organizationId, id) => db.invitation.findFirst({ where: { organizationId, id } }),
      findByTokenHash: (tokenHash) => db.invitation.findUnique({ where: { tokenHash } }),
      findActive: (organizationId, email) =>
        db.invitation.findUnique({ where: { activeKey: `${organizationId}:${email}` } }),
      list: (organizationId, status) =>
        db.invitation.findMany({
          where: { organizationId, ...(status ? { status } : {}) },
          orderBy: newestFirst,
        }),
      countPending: (organizationId, now) =>
        db.invitation.count({ where: { organizationId, status: "PENDING", expiresAt: { gt: now } } }),
      updateIf: (organizationId, id, expected, patch): Promise<Invitation | null> =>
        firstOrNull(
          db.invitation.updateManyAndReturn({
            where: {
              organizationId,
              id,
              status: expected.status,
              ...(expected.tokenHash ? { tokenHash: expected.tokenHash } : {}),
            },
            data: patch,
          }),
        ),
    },
    settings: {
      create: async (data) => {
        const row = await db.workspaceSettings.create({
          data: { ...withId(data), featureFlags: json(data.featureFlags) },
        });
        return { ...row, featureFlags: asJson(row.featureFlags) };
      },
      findByOrganization: async (organizationId) => {
        const row = await db.workspaceSettings.findUnique({ where: { organizationId } });
        return row ? { ...row, featureFlags: asJson(row.featureFlags) } : null;
      },
      listByOrganizations: async (ids) =>
        (await db.workspaceSettings.findMany({ where: { organizationId: { in: ids } } })).map((row) => ({
          ...row,
          featureFlags: asJson(row.featureFlags),
        })),
      update: async (organizationId, { featureFlags, ...patch }) => {
        const [row] = await db.workspaceSettings.updateManyAndReturn({
          where: { organizationId },
          data: { ...patch, ...(featureFlags === undefined ? {} : { featureFlags: json(featureFlags) }) },
        });
        return row ? { ...row, featureFlags: asJson(row.featureFlags) } : null;
      },
    },
    subscriptions: {
      create: (data) => db.subscription.create({ data: withId(data) }),
      findByOrganization: (organizationId) => db.subscription.findUnique({ where: { organizationId } }),
      update: (organizationId, patch) =>
        firstOrNull(db.subscription.updateManyAndReturn({ where: { organizationId }, data: patch })),
    },
    billingEvents: {
      create: async (data) => {
        const row = await db.billingEvent.create({ data: { ...withId(data), rawPayload: json(data.rawPayload) } });
        return { ...row, rawPayload: asJson(row.rawPayload) };
      },
      findByDedupeKey: async (dedupeKey) => {
        const row = await db.billingEvent.findUnique({ where: { dedupeKey } });
        return row ? { ...row, rawPayload: asJson(row.rawPayload) } : null;
      },
      list: async (organizationId, take) =>
        (await db.billingEvent.findMany({ where: { organizationId }, orderBy: newestFirst, take })).map((row) => ({
          ...row,
          rawPayload: asJson(row.rawPayload),
        })),
    },
    records: {
      create: async (data) => toRecord(await db.starterRecord.create({ data: recordData(data) })),
      createMany: async (rows) =>
        (await db.starterRecord.createManyAndReturn({ data: rows.map(recordData) })).map(toRecord),
      findById: async (organizationId, id) => {
        const row = await db.starterRecord.findFirst({ where: { organizationId, id } });
        return row ? toRecord(row) : null;
      },
      findByIdForUpdate: async (organizationId, id) => {
        await db.$queryRaw`
          SELECT 1 FROM "StarterRecord" WHERE "organizationId" = ${organizationId} AND "id" = ${id} FOR UPDATE`;
        const row = await db.starterRecord.findFirst({ where: { organizationId, id } });
        return row ? toRecord(row) : null;
      },
      findExistingCodes: async (organizationId, codes) =>
        (
          await db.starterRecord.findMany({ where: { organizationId, code: { in: codes } }, select: { code: true } })
        ).map((row) => row.code),
      update: async (organizationId, id, { metadata, ...patch }) => {
        const [row] = await db.starterRecord.updateManyAndReturn({
          where: { organizationId, id },
          data: { ...patch, ...(metadata === undefined ? {} : { metadata: json(metadata) }) },
        });
        return row ? toRecord(row) : null;
      },
      list: async (organizationId, filter, page) => {
        const where = recordWhere(organizationId, filter);
        const rows = await db.starterRecord.findMany({ where, orderBy: newestFirst, ...paging(page) });
        return { items: rows.map(toRecord), total: await db.starterRecord.count({ where }) };
      },
      countByStatus: async (organizationId) => {
        const counts: Record<RecordStatus, number> = { DRAFT: 0, ACTIVE: 0, ARCHIVED: 0 };
        const groups = await db.starterRecord.groupBy({
          by: ["status"],
          where: { organizationId },
          _count: { _all: true },
        });
        for (const group of groups) counts[group.status] = group._count._all;
        return counts;
      },
      countLive: (organizationId) => db.starterRecord.count({ where: { organizationId, archivedAt: null } }),
      listTags: async (organizationId, limit) =>
        (
          await db.$queryRaw<Array<{ tag: string }>>`
            SELECT DISTINCT unnest("tags") AS tag FROM "StarterRecord"
            WHERE "organizationId" = ${organizationId} ORDER BY tag LIMIT ${limit}`
        ).map((row) => row.tag),
    },
    notifications: {
      createMany: async (rows) => {
        await db.notification.createMany({ data: rows.map(withId) });
      },
      list: async (organizationId, userId, filter, page) => {
        const where = { organizationId, userId, ...(filter.unreadOnly ? { readAt: null } : {}) };
        return {
          items: await db.notification.findMany({ where, orderBy: newestFirst, ...paging(page) }),
          total: await db.notification.count({ where }),
        };
      },
      countUnread: (organizationId, userId) =>
        db.notification.count({ where: { organizationId, userId, readAt: null } }),
      markRead: async (organizationId, userId, id, now) => {
        await db.notification.updateMany({ where: { organizationId, userId, id, readAt: null }, data: { readAt: now } });
        return db.notification.findFirst({ where: { organizationId, userId, id } });
      },
      markAllRead: async (organizationId, userId, now) =>
        (await db.notification.updateMany({ where: { organizationId, userId, readAt: null }, data: { readAt: now } }))
          .count,
    },
    apiKeys: {
      create: (data) => db.apiKey.create({ data: withId(data) }),
      findByHash: (keyHash) => db.apiKey.findUnique({ where: { keyHash } }),
      findById: (organizationId, id) => db.apiKey.findFirst({ where: { organizationId, id } }),
      list: (organizationId) => db.apiKey.findMany({ where: { organizationId }, orderBy: newestFirst }),
      countActive: (organizationId, now) =>
        db.apiKey.count({
          where: { organizationId, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        }),
      revoke: (organizationId, id, now) =>
        firstOrNull(
          db.apiKey.updateManyAndReturn({ where: { organizationId, id, revokedAt: null }, data: { revokedAt: now } }),
        ),
      touch: async (id, now, staleBefore) => {
        await db.apiKey.updateMany({
          where: { id, OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: staleBefore } }] },
          data: { lastUsedAt: now },
        });
      },
    },
    webhookEndpoints: {
      create: (data) => db.webhookEndpoint.create({ data: withId(data) }),
      findById: (organizationId, id) => db.webhookEndpoint.findFirst({ where: { organizationId, id } }),
      list: (organizationId) => db.webhookEndpoint.findMany({ where: { organizationId }, orderBy: newestFirst }),
      listSubscribed: (organizationId, eventType) =>
        db.webhookEndpoint.findMany({
          where: { organizationId, active: true, subscribedEvents: { has: eventType } },
        }),
      count: (organizationId) => db.webhookEndpoint.count({ where: { organizationId } }),
      delete: async (organizationId, id) =>
        (await db.webhookEndpoint.deleteMany({ where: { organizationId, id } })).count > 0,
    },
    outbox: {
      enqueue: async (rows) =>
        (
          await db.outboxEvent.createManyAndReturn({
            data: rows.map((row) => ({ ...withId(row), payloadJson: json(row.payloadJson) })),
          })
        ).map(toOutbox),
      claim: async ({ now, leaseToken, lockedUntil, limit, ids }) => {
        // Dates go through ::timestamp because the columns are TIMESTAMP(3) in UTC.
        const only = ids === undefined ? Prisma.empty : Prisma.sql`AND "id" = ANY(${ids})`;
        const nowText = now.toISOString().replace("Z", "");
        const untilText = lockedUntil.toISOString().replace("Z", "");
        const claimed = await db.$queryRaw<Array<{ id: string }>>`
          UPDATE "OutboxEvent"
          SET "status" = 'PROCESSING', "leaseToken" = ${leaseToken},
              "lockedUntil" = ${untilText}::timestamp, "attempts" = "attempts" + 1
          WHERE "id" IN (
            SELECT "id" FROM "OutboxEvent"
            WHERE (("status" = 'PENDING' AND "nextAttemptAt" <= ${nowText}::timestamp)
                OR ("status" = 'PROCESSING' AND "lockedUntil" < ${nowText}::timestamp)) ${only}
            ORDER BY "nextAttemptAt", "createdAt"
            FOR UPDATE SKIP LOCKED
            LIMIT ${limit}
          )
          RETURNING "id"`;
        if (claimed.length === 0) return [];
        const rows = await db.outboxEvent.findMany({
          where: { id: { in: claimed.map((row) => row.id) }, leaseToken },
          orderBy: [{ nextAttemptAt: "asc" }, { createdAt: "asc" }],
        });
        return rows.map(toOutbox);
      },
      settle: async (id, leaseToken, patch) =>
        (
          await db.outboxEvent.updateMany({
            where: { id, leaseToken, status: "PROCESSING" },
            data: { ...outboxPatch(patch), leaseToken: null, lockedUntil: null },
          })
        ).count > 0,
      findById: async (organizationId, id) => {
        const row = await db.outboxEvent.findFirst({ where: { organizationId, id } });
        return row ? toOutbox(row) : null;
      },
      list: async (organizationId, { channel, limit }) =>
        (
          await db.outboxEvent.findMany({
            where: { organizationId, ...(channel ? { channel } : {}) },
            orderBy: newestFirst,
            take: limit,
          })
        ).map(toOutbox),
      requeue: async (organizationId, id, from, now) => {
        const [row] = await db.outboxEvent.updateManyAndReturn({
          where: { organizationId, id, status: { in: from } },
          data: {
            status: "PENDING",
            attempts: 0,
            nextAttemptAt: now,
            lastError: null,
            deliveredAt: null,
            leaseToken: null,
            lockedUntil: null,
          },
        });
        return row ? toOutbox(row) : null;
      },
      listAllForDevConsole: async (take) =>
        (await db.outboxEvent.findMany({ orderBy: newestFirst, take })).map(toOutbox),
    },
    idempotency: {
      insert: async (data) => {
        const row = await db.idempotencyRecord.create({
          data: { ...withId(data), responseJson: json(data.responseJson) },
        });
        return { ...row, responseJson: asJson(row.responseJson) };
      },
      findByScopeKey: async (scopeKey) => {
        const row = await db.idempotencyRecord.findUnique({ where: { scopeKey } });
        return row ? { ...row, responseJson: asJson(row.responseJson) } : null;
      },
      complete: async (scopeKey, statusCode, responseJson) => {
        await db.idempotencyRecord.updateMany({
          where: { scopeKey },
          data: { statusCode, responseJson: json(responseJson) },
        });
      },
      deleteExpired: async (now, scopeKey) =>
        (
          await db.idempotencyRecord.deleteMany({
            where: { expiresAt: { lte: now }, ...(scopeKey ? { scopeKey } : {}) },
          })
        ).count,
    },
    auditLogs: {
      append: async (data) => {
        const row = await db.auditLog.create({
          data: {
            ...withId(data),
            beforeJson: nullableJson(data.beforeJson),
            afterJson: nullableJson(data.afterJson),
          },
        });
        return { ...row, beforeJson: asObject(row.beforeJson), afterJson: asObject(row.afterJson) };
      },
      list: async (organizationId, filter, page) => {
        const where = auditWhere(organizationId, filter);
        const rows = await db.auditLog.findMany({ where, orderBy: newestFirst, ...paging(page) });
        return {
          items: rows.map((row) => ({
            ...row,
            beforeJson: asObject(row.beforeJson),
            afterJson: asObject(row.afterJson),
          })),
          total: await db.auditLog.count({ where }),
        };
      },
      listActions: async (organizationId) =>
        (
          await db.auditLog.findMany({
            where: { organizationId },
            distinct: ["action"],
            select: { action: true },
            orderBy: { action: "asc" },
          })
        ).map((row) => row.action),
    },
  };
}

/** Wraps every repository method so callers only ever see store errors. */
function withErrorTranslation(repositories: StoreRepositories): StoreRepositories {
  const wrapped = Object.entries(repositories).map(([name, repository]) => {
    const methods = Object.entries(repository as Record<string, (...args: unknown[]) => Promise<unknown>>).map(
      ([method, run]) => [
        method,
        async (...args: unknown[]) => {
          try {
            return await run(...args);
          } catch (error) {
            throw translateError(error);
          }
        },
      ],
    );
    return [name, Object.fromEntries(methods)];
  });
  return Object.fromEntries(wrapped) as unknown as StoreRepositories;
}

export function createPrismaStore(prisma: PrismaClient): Store {
  return {
    ...withErrorTranslation(createRepositories(prisma)),
    driver: "postgres",
    transaction: async (work) => {
      try {
        return await prisma.$transaction((tx) => work(withErrorTranslation(createRepositories(tx))));
      } catch (error) {
        throw translateError(error);
      }
    },
    ping: async () => {
      await prisma.$queryRaw`SELECT 1`;
    },
    close: () => prisma.$disconnect(),
  };
}
