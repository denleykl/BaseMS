/**
 * The persistence contract. Business logic depends on this file only, never on Prisma.
 *
 * Rules every driver must honour (see tests/store.contract.ts, run against both):
 *  - Tenant-scoped methods take organizationId as a required argument.
 *  - `transaction` gives READ COMMITTED isolation, rolls everything back on throw, and
 *    becomes unusable after a constraint violation, exactly like PostgreSQL.
 *  - Methods ending in ForUpdate take a row lock held until the transaction ends.
 *  - Conditional updates return null when the condition no longer holds.
 *  - AuditLog has no update or delete.
 */
import type {
  Account,
  ApiKey,
  AuditLog,
  BillingEvent,
  IdempotencyRecord,
  Invitation,
  InvitationStatus,
  MemberRole,
  Notification,
  Organization,
  OrganizationMember,
  OutboxChannel,
  OutboxEvent,
  OutboxStatus,
  RecordStatus,
  Session,
  StarterRecord,
  Subscription,
  User,
  Verification,
  WebhookEndpoint,
  WorkspaceSettings,
} from "@/domain/types";
import type { JsonValue } from "@/lib/json";

type Generated = "id" | "createdAt" | "updatedAt";
/** Insert shape: ids and timestamps are optional, everything else is explicit. */
export type Insert<T extends { id: string }> = Omit<T, Generated> &
  Partial<Pick<T, Extract<keyof T, Generated>>>;
export type Patch<T extends { id: string }> = Partial<Omit<T, Generated | "organizationId">>;

export interface PageRequest {
  page: number;
  pageSize: number;
}
export interface Page<T> {
  items: T[];
  total: number;
}

export interface MemberWithUser extends OrganizationMember {
  user: Pick<User, "id" | "name" | "email" | "emailVerified">;
}
export interface MembershipWithOrganization extends OrganizationMember {
  organization: Organization;
}

export interface RecordFilter {
  search?: string;
  status?: RecordStatus;
  tag?: string;
  /** Archived rows are excluded unless asked for. */
  archived?: "exclude" | "only" | "include";
}

export interface AuditFilter {
  action?: string;
  targetType?: string;
  actorUserId?: string;
  from?: Date;
  to?: Date;
}

export interface OutboxClaim {
  now: Date;
  leaseToken: string;
  lockedUntil: Date;
  limit: number;
  /** Restrict to specific rows (inline dispatch right after commit). */
  ids?: string[];
}

export interface UserRepository {
  findById(id: string): Promise<User | null>;
  findByEmail(email: string): Promise<User | null>;
  findManyByIds(ids: string[]): Promise<User[]>;
  create(data: Insert<User>): Promise<User>;
  update(id: string, patch: Patch<User>): Promise<User | null>;
}

export interface AccountRepository {
  create(data: Insert<Account>): Promise<Account>;
  findCredential(userId: string): Promise<Account | null>;
  setPassword(userId: string, passwordHash: string): Promise<boolean>;
}

export interface SessionRepository {
  create(data: Insert<Session>): Promise<Session>;
  findByToken(token: string): Promise<Session | null>;
  listActiveForUser(userId: string, now: Date): Promise<Session[]>;
  setActiveOrganization(sessionId: string, userId: string, organizationId: string | null): Promise<boolean>;
  extend(sessionId: string, expiresAt: Date): Promise<void>;
  deleteForUser(userId: string, sessionId: string): Promise<boolean>;
  deleteOthersForUser(userId: string, keepSessionId: string | null): Promise<number>;
  /** Drops the workspace from the sessions of a removed member, or of everyone once archived. */
  clearActiveOrganization(organizationId: string, userId?: string): Promise<number>;
}

export interface VerificationRepository {
  create(data: Insert<Verification>): Promise<Verification>;
  deleteByIdentifierAndValue(identifier: string, value: string): Promise<number>;
  /** Single use: deletes and returns the row if it is still valid. */
  consume(identifier: string, now: Date): Promise<Verification | null>;
}

export interface OrganizationRepository {
  create(data: Insert<Organization>): Promise<Organization>;
  findById(id: string): Promise<Organization | null>;
  findBySlug(slug: string): Promise<Organization | null>;
  update(id: string, patch: Patch<Organization>): Promise<Organization | null>;
  /**
   * Serialises every change to a workspace's membership, quotas, and plan. Any check
   * followed by a write ("is there another owner?", "is there room?") must hold this first.
   */
  lockForUpdate(id: string): Promise<Organization | null>;
}

export interface MemberRepository {
  create(data: Insert<OrganizationMember>): Promise<OrganizationMember>;
  findById(organizationId: string, memberId: string): Promise<MemberWithUser | null>;
  findByUser(organizationId: string, userId: string): Promise<OrganizationMember | null>;
  list(organizationId: string): Promise<MemberWithUser[]>;
  listForUser(userId: string): Promise<MembershipWithOrganization[]>;
  count(organizationId: string, role?: MemberRole): Promise<number>;
  updateRole(organizationId: string, memberId: string, role: MemberRole): Promise<OrganizationMember | null>;
  delete(organizationId: string, memberId: string): Promise<boolean>;
}

export interface InvitationRepository {
  create(data: Insert<Invitation>): Promise<Invitation>;
  findById(organizationId: string, id: string): Promise<Invitation | null>;
  findByTokenHash(tokenHash: string): Promise<Invitation | null>;
  findActive(organizationId: string, email: string): Promise<Invitation | null>;
  list(organizationId: string, status?: InvitationStatus): Promise<Invitation[]>;
  countPending(organizationId: string, now: Date): Promise<number>;
  /** Applies only while the row still has expectedStatus and, when given, expectedTokenHash. */
  updateIf(
    organizationId: string,
    id: string,
    expected: { status: InvitationStatus; tokenHash?: string },
    patch: Patch<Invitation>,
  ): Promise<Invitation | null>;
}

export interface SettingsRepository {
  create(data: Insert<WorkspaceSettings>): Promise<WorkspaceSettings>;
  findByOrganization(organizationId: string): Promise<WorkspaceSettings | null>;
  listByOrganizations(organizationIds: string[]): Promise<WorkspaceSettings[]>;
  update(organizationId: string, patch: Patch<WorkspaceSettings>): Promise<WorkspaceSettings | null>;
}

export interface SubscriptionRepository {
  create(data: Insert<Subscription>): Promise<Subscription>;
  findByOrganization(organizationId: string): Promise<Subscription | null>;
  update(organizationId: string, patch: Patch<Subscription>): Promise<Subscription | null>;
}

export interface BillingEventRepository {
  create(data: Insert<BillingEvent>): Promise<BillingEvent>;
  findByDedupeKey(dedupeKey: string): Promise<BillingEvent | null>;
  list(organizationId: string, limit: number): Promise<BillingEvent[]>;
}

export interface RecordRepository {
  create(data: Insert<StarterRecord>): Promise<StarterRecord>;
  createMany(data: Insert<StarterRecord>[]): Promise<StarterRecord[]>;
  findById(organizationId: string, id: string): Promise<StarterRecord | null>;
  findByIdForUpdate(organizationId: string, id: string): Promise<StarterRecord | null>;
  findExistingCodes(organizationId: string, codes: string[]): Promise<string[]>;
  update(organizationId: string, id: string, patch: Patch<StarterRecord>): Promise<StarterRecord | null>;
  list(organizationId: string, filter: RecordFilter, page: PageRequest): Promise<Page<StarterRecord>>;
  countByStatus(organizationId: string): Promise<Record<RecordStatus, number>>;
  /** Non-archived rows: what the maxActiveRecords quota counts. */
  countLive(organizationId: string): Promise<number>;
  listTags(organizationId: string, limit: number): Promise<string[]>;
}

export interface NotificationRepository {
  createMany(data: Insert<Notification>[]): Promise<void>;
  list(
    organizationId: string,
    userId: string,
    filter: { unreadOnly?: boolean },
    page: PageRequest,
  ): Promise<Page<Notification>>;
  countUnread(organizationId: string, userId: string): Promise<number>;
  markRead(organizationId: string, userId: string, id: string, now: Date): Promise<Notification | null>;
  markAllRead(organizationId: string, userId: string, now: Date): Promise<number>;
}

export interface ApiKeyRepository {
  create(data: Insert<ApiKey>): Promise<ApiKey>;
  findByHash(keyHash: string): Promise<ApiKey | null>;
  findById(organizationId: string, id: string): Promise<ApiKey | null>;
  list(organizationId: string): Promise<ApiKey[]>;
  countActive(organizationId: string, now: Date): Promise<number>;
  revoke(organizationId: string, id: string, now: Date): Promise<ApiKey | null>;
  /** Written at most once per interval, so hot keys do not hammer one row. */
  touch(id: string, now: Date, staleBefore: Date): Promise<void>;
}

export interface WebhookEndpointRepository {
  create(data: Insert<WebhookEndpoint>): Promise<WebhookEndpoint>;
  findById(organizationId: string, id: string): Promise<WebhookEndpoint | null>;
  list(organizationId: string): Promise<WebhookEndpoint[]>;
  listSubscribed(organizationId: string, eventType: string): Promise<WebhookEndpoint[]>;
  count(organizationId: string): Promise<number>;
  delete(organizationId: string, id: string): Promise<boolean>;
}

export interface OutboxRepository {
  enqueue(data: Insert<OutboxEvent>[]): Promise<OutboxEvent[]>;
  /** Atomic lease: two workers can never claim the same row. Reclaims expired leases. */
  claim(request: OutboxClaim): Promise<OutboxEvent[]>;
  /** Ends a lease. Returns false when the lease was lost to another worker. */
  settle(id: string, leaseToken: string, patch: Patch<OutboxEvent>): Promise<boolean>;
  findById(organizationId: string, id: string): Promise<OutboxEvent | null>;
  list(organizationId: string, filter: { channel?: OutboxChannel; limit: number }): Promise<OutboxEvent[]>;
  requeue(
    organizationId: string,
    id: string,
    from: OutboxStatus[],
    now: Date,
  ): Promise<OutboxEvent | null>;
  /** Cross-tenant by design: only the gated /dev workbench may call it. */
  listAllForDevConsole(limit: number): Promise<OutboxEvent[]>;
}

export interface IdempotencyRepository {
  /** Throws UniqueConstraintError when the key is already taken. */
  insert(data: Insert<IdempotencyRecord>): Promise<IdempotencyRecord>;
  findByScopeKey(scopeKey: string): Promise<IdempotencyRecord | null>;
  complete(scopeKey: string, statusCode: number, responseJson: JsonValue): Promise<void>;
  deleteExpired(now: Date, scopeKey?: string): Promise<number>;
}

export interface AuditLogRepository {
  append(data: Insert<AuditLog>): Promise<AuditLog>;
  list(organizationId: string, filter: AuditFilter, page: PageRequest): Promise<Page<AuditLog>>;
  listActions(organizationId: string): Promise<string[]>;
}

export interface StoreRepositories {
  readonly users: UserRepository;
  readonly accounts: AccountRepository;
  readonly sessions: SessionRepository;
  readonly verifications: VerificationRepository;
  readonly organizations: OrganizationRepository;
  readonly members: MemberRepository;
  readonly invitations: InvitationRepository;
  readonly settings: SettingsRepository;
  readonly subscriptions: SubscriptionRepository;
  readonly billingEvents: BillingEventRepository;
  readonly records: RecordRepository;
  readonly notifications: NotificationRepository;
  readonly apiKeys: ApiKeyRepository;
  readonly webhookEndpoints: WebhookEndpointRepository;
  readonly outbox: OutboxRepository;
  readonly idempotency: IdempotencyRepository;
  readonly auditLogs: AuditLogRepository;
}

export interface Store extends StoreRepositories {
  readonly driver: "memory" | "postgres";
  transaction<T>(work: (tx: StoreRepositories) => Promise<T>): Promise<T>;
  ping(): Promise<void>;
  close(): Promise<void>;
}

/**
 * Store errors are matched with the guards below, not `instanceof`: Next.js can load this
 * module twice in one process (see isAppError).
 */
const STORE_ERROR = Symbol.for("web-saas-base.StoreError");
type StoreErrorKind = "unique" | "foreign-key" | "conflict";

const isStoreError = (error: unknown, kind: StoreErrorKind): boolean =>
  typeof error === "object" && error !== null && STORE_ERROR in error && error[STORE_ERROR] === kind;

export class UniqueConstraintError extends Error {
  readonly [STORE_ERROR] = "unique" satisfies StoreErrorKind;
  constructor(
    readonly table: string,
    readonly fields: readonly string[],
  ) {
    super(`Unique constraint failed on ${table}(${fields.join(", ")})`);
    this.name = "UniqueConstraintError";
  }
}
export const isUniqueConstraintError = (error: unknown): error is UniqueConstraintError => isStoreError(error, "unique");

export class ForeignKeyError extends Error {
  readonly [STORE_ERROR] = "foreign-key" satisfies StoreErrorKind;
  constructor(readonly table: string) {
    super(`Foreign key constraint failed on ${table}`);
    this.name = "ForeignKeyError";
  }
}

/** Deadlock or serialization failure: safe to retry the whole transaction. */
export class TransactionConflictError extends Error {
  readonly [STORE_ERROR] = "conflict" satisfies StoreErrorKind;
  constructor(message = "Transaction conflict") {
    super(message);
    this.name = "TransactionConflictError";
  }
}
export const isTransactionConflictError = (error: unknown): error is TransactionConflictError =>
  isStoreError(error, "conflict");
