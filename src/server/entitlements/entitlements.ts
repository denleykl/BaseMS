import { z } from "zod";
import type { StoreRepositories } from "@/db/store.interface";
import type { PlanTier, Subscription } from "@/domain/types";
import { FeatureDisabledError, QuotaExceededError } from "@/lib/errors";
import type { JsonValue } from "@/lib/json";
import { FEATURES, FEATURE_LABELS, PLANS, QUOTA_LABELS, QUOTAS, type Feature, type Plan, type Quota } from "@/domain/plans";

const DAY_MS = 86_400_000;

/**
 * WorkspaceSettings.featureFlags:
 *   { "csvImportExport": false }            workspace opted out (settable in Settings)
 *   { "grants": { "customBranding": true } } operator-granted beyond the plan; the app has
 *                                            no endpoint that writes this, so a workspace
 *                                            admin cannot unlock a paid feature.
 */
const featureMap = z.object(
  Object.fromEntries(FEATURES.map((feature) => [feature, z.boolean().optional()])) as Record<
    Feature,
    z.ZodOptional<z.ZodBoolean>
  >,
);
const featureFlagsSchema = featureMap.extend({ grants: featureMap.default({}) });
export type FeatureFlags = z.output<typeof featureFlagsSchema>;

export function parseFeatureFlags(value: JsonValue): FeatureFlags {
  const result = featureFlagsSchema.safeParse(value);
  return result.success ? result.data : { grants: {} };
}

/** Days a lapsed subscription keeps its plan before falling back to FREE. */
const GRACE_DAYS: Readonly<Record<Subscription["status"], number>> = {
  TRIALING: 0,
  ACTIVE: 7,
  PAST_DUE: 7,
  CANCELLED: 0,
};

export function effectiveTier(
  subscription: Pick<Subscription, "planTier" | "status" | "currentPeriodEnd">,
  now: Date,
): PlanTier {
  if (subscription.planTier === "FREE" || subscription.currentPeriodEnd === null) return subscription.planTier;
  const cutoff = subscription.currentPeriodEnd.getTime() + GRACE_DAYS[subscription.status] * DAY_MS;
  return now.getTime() > cutoff ? "FREE" : subscription.planTier;
}

export interface Entitlements {
  plan: Plan;
  /** What the workspace pays for; differs from plan.tier once a subscription lapses. */
  subscribedTier: PlanTier;
  features: Record<Feature, boolean>;
  flags: FeatureFlags;
}

export async function loadEntitlements(
  repos: StoreRepositories,
  organizationId: string,
  now: Date,
): Promise<Entitlements> {
  // Sequential on purpose: repos may be a transaction, which owns a single connection.
  const subscription = await repos.subscriptions.findByOrganization(organizationId);
  const settings = await repos.settings.findByOrganization(organizationId);
  const plan = PLANS[subscription ? effectiveTier(subscription, now) : "FREE"];
  const flags = parseFeatureFlags(settings?.featureFlags ?? {});
  const features = Object.fromEntries(
    FEATURES.map((feature) => [
      feature,
      flags[feature] !== false && (plan.features[feature] || flags.grants[feature] === true),
    ]),
  ) as Record<Feature, boolean>;
  return { plan, subscribedTier: subscription?.planTier ?? "FREE", features, flags };
}

export async function countUsage(
  repos: StoreRepositories,
  organizationId: string,
  quota: Quota,
  now: Date,
): Promise<number> {
  switch (quota) {
    case "maxMembers":
      return repos.members.count(organizationId);
    case "maxActiveRecords":
      return repos.records.countLive(organizationId);
    case "maxApiKeys":
      return repos.apiKeys.countActive(organizationId, now);
    case "maxWebhookEndpoints":
      return repos.webhookEndpoints.count(organizationId);
  }
}

const isQuota = (key: Feature | Quota): key is Quota => (QUOTAS as readonly string[]).includes(key);

export interface EntitlementCheck {
  now: Date;
  /** Rows about to be added. Default 1. */
  adding?: number;
  /** Extra units to count as used, such as pending invitations. */
  reserved?: number;
}

/**
 * Throws FeatureDisabledError (403) or QuotaExceededError (402).
 *
 * Quota checks are check-then-write, so call this inside a transaction that already holds
 * `organizations.lockForUpdate(organizationId)`.
 */
export async function assertEntitlement(
  repos: StoreRepositories,
  organizationId: string,
  key: Feature | Quota,
  { now, adding = 1, reserved = 0 }: EntitlementCheck,
): Promise<Entitlements> {
  const entitlements = await loadEntitlements(repos, organizationId, now);
  const { plan } = entitlements;
  if (!isQuota(key)) {
    if (entitlements.features[key]) return entitlements;
    const optedOut = entitlements.flags[key] === false && (plan.features[key] || entitlements.flags.grants[key] === true);
    throw new FeatureDisabledError(
      key,
      plan.tier,
      optedOut
        ? `${FEATURE_LABELS[key]} is turned off for this workspace. An admin can turn it on in Settings.`
        : `${FEATURE_LABELS[key]} is not included in the ${plan.label} plan. Upgrade to use it.`,
    );
  }
  const limit = plan.quotas[key];
  if (limit === null) return entitlements;
  const used = (await countUsage(repos, organizationId, key, now)) + reserved;
  if (used + adding > limit)
    throw new QuotaExceededError(
      key,
      limit,
      used,
      plan.tier,
      limit === 0
        ? `${QUOTA_LABELS[key]} are not included in the ${plan.label} plan. Upgrade to add one.`
        : `${QUOTA_LABELS[key]}: ${used} of ${limit} used on the ${plan.label} plan. Upgrade or free up space first.`,
    );
  return entitlements;
}
