import type { JsonObject, JsonValue } from "@/lib/json";

export const MEMBER_ROLES = ["OWNER", "ADMIN", "MEMBER", "VIEWER"] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];
export const INVITABLE_ROLES = ["ADMIN", "MEMBER", "VIEWER"] as const;

export type InvitationStatus = "PENDING" | "ACCEPTED" | "REVOKED" | "EXPIRED";

export const PLAN_TIERS = ["FREE", "STARTER", "PRO", "ENTERPRISE"] as const;
export type PlanTier = (typeof PLAN_TIERS)[number];
export type SubscriptionStatus = "TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELLED";
export type BillingEventStatus = "PENDING" | "PROCESSED" | "IGNORED" | "REJECTED";

export const RECORD_STATUSES = ["DRAFT", "ACTIVE", "ARCHIVED"] as const;
export type RecordStatus = (typeof RECORD_STATUSES)[number];

export type OutboxChannel = "EMAIL" | "SMS" | "WEBHOOK" | "INTERNAL";
export type OutboxStatus = "PENDING" | "PROCESSING" | "DELIVERED" | "DEAD_LETTER";

export const API_KEY_SCOPES = [
  "records:read",
  "records:write",
  "records:delete",
  "billing:read",
  "audit:read",
  "members:read",
] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export const WEBHOOK_EVENTS = [
  "record.created",
  "record.updated",
  "record.archived",
  "record.restored",
  "member.joined",
  "member.removed",
  "subscription.updated",
] as const;
export type WebhookEventType = (typeof WEBHOOK_EVENTS)[number];

export interface User {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Account {
  id: string;
  accountId: string;
  providerId: string;
  userId: string;
  password: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Session {
  id: string;
  userId: string;
  token: string;
  expiresAt: Date;
  ipAddress: string | null;
  userAgent: string | null;
  activeOrganizationId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Verification {
  id: string;
  identifier: string;
  value: string;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrganizationMember {
  id: string;
  organizationId: string;
  userId: string;
  role: MemberRole;
  createdAt: Date;
  updatedAt: Date;
}

export interface Invitation {
  id: string;
  organizationId: string;
  email: string;
  role: MemberRole;
  status: InvitationStatus;
  tokenHash: string;
  activeKey: string | null;
  invitedById: string | null;
  expiresAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface WorkspaceSettings {
  id: string;
  organizationId: string;
  displayName: string;
  brandColor: string;
  timezone: string;
  currency: string;
  taxIdLabel: string | null;
  featureFlags: JsonValue;
  createdAt: Date;
  updatedAt: Date;
}

export interface Subscription {
  id: string;
  organizationId: string;
  planTier: PlanTier;
  status: SubscriptionStatus;
  currentPeriodStart: Date;
  currentPeriodEnd: Date | null;
  externalProvider: string | null;
  externalRef: string | null;
  lastEventAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface BillingEvent {
  id: string;
  organizationId: string;
  dedupeKey: string;
  payloadHash: string;
  provider: string;
  eventType: string;
  amountMinor: number;
  currency: string;
  status: BillingEventStatus;
  statusReason: string | null;
  rawPayload: JsonValue;
  processedAt: Date | null;
  createdAt: Date;
}

export interface StarterRecord {
  id: string;
  organizationId: string;
  code: string;
  title: string;
  status: RecordStatus;
  summary: string | null;
  amountKes: number | null;
  tags: string[];
  metadata: JsonValue;
  createdById: string | null;
  updatedById: string | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Notification {
  id: string;
  organizationId: string;
  userId: string;
  category: string;
  title: string;
  body: string;
  linkPath: string | null;
  readAt: Date | null;
  createdAt: Date;
}

export interface ApiKey {
  id: string;
  organizationId: string;
  name: string;
  keyPrefix: string;
  keyHash: string;
  scopes: string[];
  createdById: string | null;
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface WebhookEndpoint {
  id: string;
  organizationId: string;
  url: string;
  description: string | null;
  subscribedEvents: string[];
  signingSecretEncrypted: string;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface OutboxEvent {
  id: string;
  eventId: string;
  organizationId: string | null;
  channel: OutboxChannel;
  eventType: string;
  target: string;
  payloadJson: JsonValue;
  status: OutboxStatus;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: Date;
  leaseToken: string | null;
  lockedUntil: Date | null;
  lastError: string | null;
  deliveredAt: Date | null;
  createdAt: Date;
}

export interface IdempotencyRecord {
  id: string;
  scopeKey: string;
  requestHash: string;
  statusCode: number;
  responseJson: JsonValue;
  expiresAt: Date;
  createdAt: Date;
}

export interface AuditLog {
  id: string;
  organizationId: string;
  actorUserId: string | null;
  actorApiKeyId: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  beforeJson: JsonObject | null;
  afterJson: JsonObject | null;
  requestId: string | null;
  ipAddress: string | null;
  createdAt: Date;
}
