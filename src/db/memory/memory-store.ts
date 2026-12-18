import type {
  Account,
  ApiKey,
  AuditLog,
  BillingEvent,
  IdempotencyRecord,
  Invitation,
  Notification,
  Organization,
  OrganizationMember,
  OutboxEvent,
  RecordStatus,
  Session,
  StarterRecord,
  Subscription,
  User,
  Verification,
  WebhookEndpoint,
  WorkspaceSettings,
} from "@/domain/types";
import { newId } from "@/lib/crypto";
import type {
  AuditFilter,
  MembershipWithOrganization,
  MemberWithUser,
  Page,
  PageRequest,
  RecordFilter,
  Store,
  StoreRepositories,
} from "../store.interface";
import { MemoryDatabase, type MemoryTransaction, type TableDefinition } from "./engine";

const org = { organizationId: "organizations" };
const TABLES = {
  users: { unique: [["email"]] },
  accounts: { unique: [["providerId", "accountId"]], references: { userId: "users" } },
  sessions: { unique: [["token"]], references: { userId: "users" } },
  verifications: {},
  organizations: { unique: [["slug"]] },
  members: { unique: [["organizationId", "userId"]], references: { ...org, userId: "users" } },
  invitations: { unique: [["tokenHash"], ["activeKey"]], references: org },
  settings: { unique: [["organizationId"]], references: org },
  subscriptions: { unique: [["organizationId"]], references: org },
  billingEvents: { unique: [["dedupeKey"]], references: org },
  records: { unique: [["organizationId", "code"]], references: org },
  notifications: { references: { ...org, userId: "users" } },
  apiKeys: { unique: [["keyHash"]], references: org },
  webhookEndpoints: { references: org },
  outbox: { unique: [["eventId"]], references: org },
  idempotency: { unique: [["scopeKey"]] },
  auditLogs: { references: org },
} as const satisfies Record<string, TableDefinition>;

type Run = <T>(work: (tx: MemoryTransaction) => Promise<T>) => Promise<T>;
type Identified = { id: string; createdAt: Date };

const newestFirst = (a: Identified, b: Identified) =>
  b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1);
const oldestFirst = (a: Identified, b: Identified) => -newestFirst(a, b);

function paginate<T>(rows: T[], { page, pageSize }: PageRequest): Page<T> {
  return { items: rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length };
}

type Stamp = { id?: string; createdAt?: Date };
function stamp<T extends Stamp>(data: T): T & { id: string; createdAt: Date } {
  return { ...data, id: data.id ?? newId(), createdAt: data.createdAt ?? new Date() };
}
function stampBoth<T extends Stamp & { updatedAt?: Date }>(data: T): T & { id: string; createdAt: Date; updatedAt: Date } {
  const stamped = stamp(data);
  return { ...stamped, updatedAt: data.updatedAt ?? stamped.createdAt };
}
const first = <T>(rows: T[]): T | null => rows[0] ?? null;

function matchesRecord(organizationId: string, filter: RecordFilter) {
  const needle = filter.search?.trim().toLowerCase();
  const archived = filter.archived ?? "exclude";
  return (row: StarterRecord) =>
    row.organizationId === organizationId &&
    (archived === "include" || (archived === "only") === (row.archivedAt !== null)) &&
    (filter.status === undefined || row.status === filter.status) &&
    (filter.tag === undefined || row.tags.includes(filter.tag)) &&
    (!needle || [row.code, row.title, row.summary ?? ""].some((text) => text.toLowerCase().includes(needle)));
}

function matchesAudit(organizationId: string, filter: AuditFilter) {
  return (row: AuditLog) =>
    row.organizationId === organizationId &&
    (filter.action === undefined || row.action === filter.action) &&
    (filter.targetType === undefined || row.targetType === filter.targetType) &&
    (filter.actorUserId === undefined || row.actorUserId === filter.actorUserId) &&
    (filter.from === undefined || row.createdAt >= filter.from) &&
    (filter.to === undefined || row.createdAt <= filter.to);
}

function createRepositories(run: Run): StoreRepositories {
  const withUser = async (tx: MemoryTransaction, member: OrganizationMember): Promise<MemberWithUser> => {
    const user = first(await tx.find<User>("users", (row) => row.id === member.userId));
    if (!user) throw new Error("Member without user");
    return {
      ...member,
      user: { id: user.id, name: user.name, email: user.email, emailVerified: user.emailVerified },
    };
  };

  return {
    users: {
      findById: (id) => run(async (tx) => first(await tx.find<User>("users", (u) => u.id === id))),
      findByEmail: (email) => run(async (tx) => first(await tx.find<User>("users", (u) => u.email === email))),
      findManyByIds: (ids) => run((tx) => tx.find<User>("users", (u) => ids.includes(u.id))),
      create: (data) => run((tx) => tx.insert<User>("users", stampBoth(data))),
      update: (id, patch) =>
        run(async (tx) =>
          first(await tx.update<User>("users", (u) => u.id === id, () => ({ ...patch, updatedAt: new Date() }))),
        ),
    },
    accounts: {
      create: (data) => run((tx) => tx.insert<Account>("accounts", stampBoth(data))),
      findCredential: (userId) =>
        run(async (tx) =>
          first(await tx.find<Account>("accounts", (a) => a.userId === userId && a.providerId === "credential")),
        ),
      setPassword: (userId, password) =>
        run(async (tx) => {
          const rows = await tx.update<Account>(
            "accounts",
            (a) => a.userId === userId && a.providerId === "credential",
            () => ({ password, updatedAt: new Date() }),
          );
          return rows.length > 0;
        }),
    },
    sessions: {
      create: (data) => run((tx) => tx.insert<Session>("sessions", stampBoth(data))),
      findByToken: (token) => run(async (tx) => first(await tx.find<Session>("sessions", (s) => s.token === token))),
      listActiveForUser: (userId, now) =>
        run(async (tx) =>
          (await tx.find<Session>("sessions", (s) => s.userId === userId && s.expiresAt > now)).sort(newestFirst),
        ),
      setActiveOrganization: (sessionId, userId, organizationId) =>
        run(async (tx) => {
          const rows = await tx.update<Session>(
            "sessions",
            (s) => s.id === sessionId && s.userId === userId,
            () => ({ activeOrganizationId: organizationId, updatedAt: new Date() }),
          );
          return rows.length > 0;
        }),
      extend: (sessionId, expiresAt) =>
        run(async (tx) => {
          await tx.update<Session>("sessions", (s) => s.id === sessionId, () => ({ expiresAt, updatedAt: new Date() }));
        }),
      deleteForUser: (userId, sessionId) =>
        run(async (tx) =>
          (await tx.delete<Session>("sessions", (s) => s.id === sessionId && s.userId === userId)).length > 0,
        ),
      deleteOthersForUser: (userId, keep) =>
        run(async (tx) => (await tx.delete<Session>("sessions", (s) => s.userId === userId && s.id !== keep)).length),
      clearActiveOrganization: (organizationId, userId) =>
        run(async (tx) => {
          const rows = await tx.update<Session>(
            "sessions",
            (s) => s.activeOrganizationId === organizationId && (userId === undefined || s.userId === userId),
            () => ({ activeOrganizationId: null, updatedAt: new Date() }),
          );
          return rows.length;
        }),
    },
    verifications: {
      create: (data) => run((tx) => tx.insert<Verification>("verifications", stampBoth(data))),
      deleteByIdentifierAndValue: (identifier, value) =>
        run(
          async (tx) =>
            (
              await tx.delete<Verification>(
                "verifications",
                (v) => v.identifier.startsWith(`${identifier}:`) && v.value === value,
              )
            ).length,
        ),
      consume: (identifier, now) =>
        run(async (tx) => {
          const row = first(await tx.delete<Verification>("verifications", (v) => v.identifier === identifier));
          return row && row.expiresAt > now ? row : null;
        }),
    },
    organizations: {
      create: (data) => run((tx) => tx.insert<Organization>("organizations", stampBoth(data))),
      findById: (id) => run(async (tx) => first(await tx.find<Organization>("organizations", (o) => o.id === id))),
      findBySlug: (slug) =>
        run(async (tx) => first(await tx.find<Organization>("organizations", (o) => o.slug === slug))),
      update: (id, patch) =>
        run(async (tx) =>
          first(
            await tx.update<Organization>("organizations", (o) => o.id === id, () => ({
              ...patch,
              updatedAt: new Date(),
            })),
          ),
        ),
      lockForUpdate: (id) =>
        run(async (tx) => first(await tx.lock<Organization>("organizations", (o) => o.id === id))),
    },
    members: {
      create: (data) => run((tx) => tx.insert<OrganizationMember>("members", stampBoth(data))),
      findById: (organizationId, memberId) =>
        run(async (tx) => {
          const member = first(
            await tx.find<OrganizationMember>(
              "members",
              (m) => m.organizationId === organizationId && m.id === memberId,
            ),
          );
          return member ? withUser(tx, member) : null;
        }),
      findByUser: (organizationId, userId) =>
        run(async (tx) =>
          first(
            await tx.find<OrganizationMember>(
              "members",
              (m) => m.organizationId === organizationId && m.userId === userId,
            ),
          ),
        ),
      list: (organizationId) =>
        run(async (tx) => {
          const members = await tx.find<OrganizationMember>("members", (m) => m.organizationId === organizationId);
          return Promise.all(members.sort(oldestFirst).map((member) => withUser(tx, member)));
        }),
      listForUser: (userId) =>
        run(async (tx) => {
          const members = await tx.find<OrganizationMember>("members", (m) => m.userId === userId);
          const ids = members.map((m) => m.organizationId);
          const organizations = await tx.find<Organization>(
            "organizations",
            (o) => ids.includes(o.id) && o.archivedAt === null,
          );
          return members.sort(oldestFirst).flatMap((member): MembershipWithOrganization[] => {
            const organization = organizations.find((o) => o.id === member.organizationId);
            return organization ? [{ ...member, organization }] : [];
          });
        }),
      count: (organizationId, role) =>
        run(
          async (tx) =>
            (
              await tx.find<OrganizationMember>(
                "members",
                (m) => m.organizationId === organizationId && (role === undefined || m.role === role),
              )
            ).length,
        ),
      updateRole: (organizationId, memberId, role) =>
        run(async (tx) =>
          first(
            await tx.update<OrganizationMember>(
              "members",
              (m) => m.organizationId === organizationId && m.id === memberId,
              () => ({ role, updatedAt: new Date() }),
            ),
          ),
        ),
      delete: (organizationId, memberId) =>
        run(
          async (tx) =>
            (
              await tx.delete<OrganizationMember>(
                "members",
                (m) => m.organizationId === organizationId && m.id === memberId,
              )
            ).length > 0,
        ),
    },
    invitations: {
      create: (data) => run((tx) => tx.insert<Invitation>("invitations", stampBoth(data))),
      findById: (organizationId, id) =>
        run(async (tx) =>
          first(await tx.find<Invitation>("invitations", (i) => i.organizationId === organizationId && i.id === id)),
        ),
      findByTokenHash: (tokenHash) =>
        run(async (tx) => first(await tx.find<Invitation>("invitations", (i) => i.tokenHash === tokenHash))),
      findActive: (organizationId, email) =>
        run(async (tx) =>
          first(await tx.find<Invitation>("invitations", (i) => i.activeKey === `${organizationId}:${email}`)),
        ),
      list: (organizationId, status) =>
        run(async (tx) =>
          (
            await tx.find<Invitation>(
              "invitations",
              (i) => i.organizationId === organizationId && (status === undefined || i.status === status),
            )
          ).sort(newestFirst),
        ),
      countPending: (organizationId, now) =>
        run(
          async (tx) =>
            (
              await tx.find<Invitation>(
                "invitations",
                (i) => i.organizationId === organizationId && i.status === "PENDING" && i.expiresAt > now,
              )
            ).length,
        ),
      updateIf: (organizationId, id, expected, patch) =>
        run(async (tx) =>
          first(
            await tx.update<Invitation>(
              "invitations",
              (i) =>
                i.organizationId === organizationId &&
                i.id === id &&
                i.status === expected.status &&
                (expected.tokenHash === undefined || i.tokenHash === expected.tokenHash),
              () => ({ ...patch, updatedAt: new Date() }),
            ),
          ),
        ),
    },
    settings: {
      create: (data) => run((tx) => tx.insert<WorkspaceSettings>("settings", stampBoth(data))),
      findByOrganization: (organizationId) =>
        run(async (tx) =>
          first(await tx.find<WorkspaceSettings>("settings", (s) => s.organizationId === organizationId)),
        ),
      listByOrganizations: (ids) =>
        run((tx) => tx.find<WorkspaceSettings>("settings", (s) => ids.includes(s.organizationId))),
      update: (organizationId, patch) =>
        run(async (tx) =>
          first(
            await tx.update<WorkspaceSettings>(
              "settings",
              (s) => s.organizationId === organizationId,
              () => ({ ...patch, updatedAt: new Date() }),
            ),
          ),
        ),
    },
    subscriptions: {
      create: (data) => run((tx) => tx.insert<Subscription>("subscriptions", stampBoth(data))),
      findByOrganization: (organizationId) =>
        run(async (tx) =>
          first(await tx.find<Subscription>("subscriptions", (s) => s.organizationId === organizationId)),
        ),
      update: (organizationId, patch) =>
        run(async (tx) =>
          first(
            await tx.update<Subscription>(
              "subscriptions",
              (s) => s.organizationId === organizationId,
              () => ({ ...patch, updatedAt: new Date() }),
            ),
          ),
        ),
    },
    billingEvents: {
      create: (data) => run((tx) => tx.insert<BillingEvent>("billingEvents", stamp(data))),
      findByDedupeKey: (dedupeKey) =>
        run(async (tx) => first(await tx.find<BillingEvent>("billingEvents", (e) => e.dedupeKey === dedupeKey))),
      list: (organizationId, limit) =>
        run(async (tx) =>
          (await tx.find<BillingEvent>("billingEvents", (e) => e.organizationId === organizationId))
            .sort(newestFirst)
            .slice(0, limit),
        ),
    },
    records: {
      create: (data) => run((tx) => tx.insert<StarterRecord>("records", stampBoth(data))),
      createMany: (rows) =>
        run(async (tx) => {
          const created: StarterRecord[] = [];
          for (const row of rows) created.push(await tx.insert<StarterRecord>("records", stampBoth(row)));
          return created;
        }),
      findById: (organizationId, id) =>
        run(async (tx) =>
          first(await tx.find<StarterRecord>("records", (r) => r.organizationId === organizationId && r.id === id)),
        ),
      findByIdForUpdate: (organizationId, id) =>
        run(async (tx) =>
          first(await tx.lock<StarterRecord>("records", (r) => r.organizationId === organizationId && r.id === id)),
        ),
      findExistingCodes: (organizationId, codes) =>
        run(async (tx) => {
          const wanted = new Set(codes);
          return (
            await tx.find<StarterRecord>("records", (r) => r.organizationId === organizationId && wanted.has(r.code))
          ).map((r) => r.code);
        }),
      update: (organizationId, id, patch) =>
        run(async (tx) =>
          first(
            await tx.update<StarterRecord>(
              "records",
              (r) => r.organizationId === organizationId && r.id === id,
              () => ({ ...patch, updatedAt: new Date() }),
            ),
          ),
        ),
      list: (organizationId, filter, page) =>
        run(async (tx) =>
          paginate(
            (await tx.find<StarterRecord>("records", matchesRecord(organizationId, filter))).sort(newestFirst),
            page,
          ),
        ),
      countByStatus: (organizationId) =>
        run(async (tx) => {
          const counts: Record<RecordStatus, number> = { DRAFT: 0, ACTIVE: 0, ARCHIVED: 0 };
          for (const row of await tx.find<StarterRecord>("records", (r) => r.organizationId === organizationId))
            counts[row.status] += 1;
          return counts;
        }),
      countLive: (organizationId) =>
        run(
          async (tx) =>
            (
              await tx.find<StarterRecord>(
                "records",
                (r) => r.organizationId === organizationId && r.archivedAt === null,
              )
            ).length,
        ),
      listTags: (organizationId, limit) =>
        run(async (tx) => {
          const rows = await tx.find<StarterRecord>("records", (r) => r.organizationId === organizationId);
          return [...new Set(rows.flatMap((r) => r.tags))].sort().slice(0, limit);
        }),
    },
    notifications: {
      createMany: (rows) =>
        run(async (tx) => {
          for (const row of rows) await tx.insert<Notification>("notifications", stamp(row));
        }),
      list: (organizationId, userId, filter, page) =>
        run(async (tx) =>
          paginate(
            (
              await tx.find<Notification>(
                "notifications",
                (n) =>
                  n.organizationId === organizationId &&
                  n.userId === userId &&
                  (!filter.unreadOnly || n.readAt === null),
              )
            ).sort(newestFirst),
            page,
          ),
        ),
      countUnread: (organizationId, userId) =>
        run(
          async (tx) =>
            (
              await tx.find<Notification>(
                "notifications",
                (n) => n.organizationId === organizationId && n.userId === userId && n.readAt === null,
              )
            ).length,
        ),
      markRead: (organizationId, userId, id, now) =>
        run(async (tx) =>
          first(
            await tx.update<Notification>(
              "notifications",
              (n) => n.organizationId === organizationId && n.userId === userId && n.id === id,
              (n) => ({ readAt: n.readAt ?? now }),
            ),
          ),
        ),
      markAllRead: (organizationId, userId, now) =>
        run(
          async (tx) =>
            (
              await tx.update<Notification>(
                "notifications",
                (n) => n.organizationId === organizationId && n.userId === userId && n.readAt === null,
                () => ({ readAt: now }),
              )
            ).length,
        ),
    },
    apiKeys: {
      create: (data) => run((tx) => tx.insert<ApiKey>("apiKeys", stamp(data))),
      findByHash: (keyHash) =>
        run(async (tx) => first(await tx.find<ApiKey>("apiKeys", (k) => k.keyHash === keyHash))),
      findById: (organizationId, id) =>
        run(async (tx) =>
          first(await tx.find<ApiKey>("apiKeys", (k) => k.organizationId === organizationId && k.id === id)),
        ),
      list: (organizationId) =>
        run(async (tx) =>
          (await tx.find<ApiKey>("apiKeys", (k) => k.organizationId === organizationId)).sort(newestFirst),
        ),
      countActive: (organizationId, now) =>
        run(
          async (tx) =>
            (
              await tx.find<ApiKey>(
                "apiKeys",
                (k) =>
                  k.organizationId === organizationId &&
                  k.revokedAt === null &&
                  (k.expiresAt === null || k.expiresAt > now),
              )
            ).length,
        ),
      revoke: (organizationId, id, now) =>
        run(async (tx) =>
          first(
            await tx.update<ApiKey>(
              "apiKeys",
              (k) => k.organizationId === organizationId && k.id === id && k.revokedAt === null,
              () => ({ revokedAt: now }),
            ),
          ),
        ),
      touch: (id, now, staleBefore) =>
        run(async (tx) => {
          await tx.update<ApiKey>(
            "apiKeys",
            (k) => k.id === id && (k.lastUsedAt === null || k.lastUsedAt < staleBefore),
            () => ({ lastUsedAt: now }),
          );
        }),
    },
    webhookEndpoints: {
      create: (data) => run((tx) => tx.insert<WebhookEndpoint>("webhookEndpoints", stampBoth(data))),
      findById: (organizationId, id) =>
        run(async (tx) =>
          first(
            await tx.find<WebhookEndpoint>(
              "webhookEndpoints",
              (w) => w.organizationId === organizationId && w.id === id,
            ),
          ),
        ),
      list: (organizationId) =>
        run(async (tx) =>
          (await tx.find<WebhookEndpoint>("webhookEndpoints", (w) => w.organizationId === organizationId)).sort(
            newestFirst,
          ),
        ),
      listSubscribed: (organizationId, eventType) =>
        run((tx) =>
          tx.find<WebhookEndpoint>(
            "webhookEndpoints",
            (w) => w.organizationId === organizationId && w.active && w.subscribedEvents.includes(eventType),
          ),
        ),
      count: (organizationId) =>
        run(
          async (tx) =>
            (await tx.find<WebhookEndpoint>("webhookEndpoints", (w) => w.organizationId === organizationId)).length,
        ),
      delete: (organizationId, id) =>
        run(
          async (tx) =>
            (
              await tx.delete<WebhookEndpoint>(
                "webhookEndpoints",
                (w) => w.organizationId === organizationId && w.id === id,
              )
            ).length > 0,
        ),
    },
    outbox: {
      enqueue: (rows) =>
        run(async (tx) => {
          const created: OutboxEvent[] = [];
          for (const row of rows) created.push(await tx.insert<OutboxEvent>("outbox", stamp(row)));
          return created;
        }),
      claim: ({ now, leaseToken, lockedUntil, limit, ids }) =>
        run(async (tx) => {
          const due = (e: OutboxEvent) =>
            (ids === undefined || ids.includes(e.id)) &&
            ((e.status === "PENDING" && e.nextAttemptAt <= now) ||
              (e.status === "PROCESSING" && e.lockedUntil !== null && e.lockedUntil < now));
          const rows = await tx.lock<OutboxEvent>("outbox", due, {
            skipLocked: true,
            limit,
            orderBy: (a, b) => a.nextAttemptAt.getTime() - b.nextAttemptAt.getTime() || oldestFirst(a, b),
          });
          const claimed = rows.map((row) => row.id);
          return tx.update<OutboxEvent>("outbox", (e) => claimed.includes(e.id), (e) => ({
            status: "PROCESSING",
            leaseToken,
            lockedUntil,
            attempts: e.attempts + 1,
          }));
        }),
      settle: (id, leaseToken, patch) =>
        run(
          async (tx) =>
            (
              await tx.update<OutboxEvent>(
                "outbox",
                (e) => e.id === id && e.status === "PROCESSING" && e.leaseToken === leaseToken,
                () => ({ ...patch, leaseToken: null, lockedUntil: null }),
              )
            ).length > 0,
        ),
      findById: (organizationId, id) =>
        run(async (tx) =>
          first(await tx.find<OutboxEvent>("outbox", (e) => e.organizationId === organizationId && e.id === id)),
        ),
      list: (organizationId, { channel, limit }) =>
        run(async (tx) =>
          (
            await tx.find<OutboxEvent>(
              "outbox",
              (e) => e.organizationId === organizationId && (channel === undefined || e.channel === channel),
            )
          )
            .sort(newestFirst)
            .slice(0, limit),
        ),
      requeue: (organizationId, id, from, now) =>
        run(async (tx) =>
          first(
            await tx.update<OutboxEvent>(
              "outbox",
              (e) => e.organizationId === organizationId && e.id === id && from.includes(e.status),
              () => ({
                status: "PENDING",
                attempts: 0,
                nextAttemptAt: now,
                lastError: null,
                deliveredAt: null,
                leaseToken: null,
                lockedUntil: null,
              }),
            ),
          ),
        ),
      listAllForDevConsole: (limit) =>
        run(async (tx) => (await tx.find<OutboxEvent>("outbox", () => true)).sort(newestFirst).slice(0, limit)),
    },
    idempotency: {
      insert: (data) => run((tx) => tx.insert<IdempotencyRecord>("idempotency", stamp(data))),
      findByScopeKey: (scopeKey) =>
        run(async (tx) => first(await tx.find<IdempotencyRecord>("idempotency", (r) => r.scopeKey === scopeKey))),
      complete: (scopeKey, statusCode, responseJson) =>
        run(async (tx) => {
          await tx.update<IdempotencyRecord>(
            "idempotency",
            (r) => r.scopeKey === scopeKey,
            () => ({ statusCode, responseJson }),
          );
        }),
      deleteExpired: (now, scopeKey) =>
        run(
          async (tx) =>
            (
              await tx.delete<IdempotencyRecord>(
                "idempotency",
                (r) => r.expiresAt <= now && (scopeKey === undefined || r.scopeKey === scopeKey),
              )
            ).length,
        ),
    },
    auditLogs: {
      append: (data) => run((tx) => tx.insert<AuditLog>("auditLogs", stamp(data))),
      list: (organizationId, filter, page) =>
        run(async (tx) =>
          paginate(
            (await tx.find<AuditLog>("auditLogs", matchesAudit(organizationId, filter))).sort(newestFirst),
            page,
          ),
        ),
      listActions: (organizationId) =>
        run(async (tx) => {
          const rows = await tx.find<AuditLog>("auditLogs", (a) => a.organizationId === organizationId);
          return [...new Set(rows.map((row) => row.action))].sort();
        }),
    },
  };
}

export function createMemoryStore(): Store {
  const database = new MemoryDatabase(TABLES);
  return {
    ...createRepositories((work) => database.transaction(work)),
    driver: "memory",
    transaction: (work) => database.transaction((tx) => work(createRepositories((inner) => inner(tx)))),
    ping: async () => {
      database.committed("organizations");
    },
    close: async () => undefined,
  };
}
