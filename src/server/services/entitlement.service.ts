import type { PlanTier, SubscriptionStatus } from "@/domain/types";
import { FEATURES, FEATURE_LABELS, QUOTAS, QUOTA_LABELS, type Feature, type Quota } from "@/domain/plans";
import type { ServiceDeps } from "../deps";
import { assertEntitlement, countUsage, loadEntitlements, type Entitlements } from "../entitlements/entitlements";
import type { TenantContext } from "../tenancy/context";

export interface EntitlementSnapshot {
  planTier: PlanTier;
  planLabel: string;
  subscribedTier: PlanTier;
  status: SubscriptionStatus;
  priceMinor: number | null;
  currentPeriodEnd: Date | null;
  auditRetentionDays: number | null;
  quotas: Array<{ key: Quota; label: string; used: number; limit: number | null }>;
  features: Array<{ key: Feature; label: string; enabled: boolean; inPlan: boolean; optedOut: boolean }>;
}

export function createEntitlementService({ store, now }: ServiceDeps) {
  return {
    load: (ctx: TenantContext): Promise<Entitlements> => loadEntitlements(store, ctx.organizationId, now()),

    /** For reads and single-step features. Quota-guarded writes check inside their transaction. */
    assertEntitlement: (ctx: TenantContext, key: Feature | Quota): Promise<Entitlements> =>
      assertEntitlement(store, ctx.organizationId, key, { now: now() }),

    async snapshot(ctx: TenantContext): Promise<EntitlementSnapshot> {
      const at = now();
      const { plan, subscribedTier, features, flags } = await loadEntitlements(store, ctx.organizationId, at);
      const subscription = await store.subscriptions.findByOrganization(ctx.organizationId);
      const quotas = await Promise.all(
        QUOTAS.map(async (key) => ({
          key,
          label: QUOTA_LABELS[key],
          used: await countUsage(store, ctx.organizationId, key, at),
          limit: plan.quotas[key],
        })),
      );
      return {
        planTier: plan.tier,
        planLabel: plan.label,
        subscribedTier,
        status: subscription?.status ?? "ACTIVE",
        priceMinor: plan.priceMinor,
        currentPeriodEnd: subscription?.currentPeriodEnd ?? null,
        auditRetentionDays: plan.auditRetentionDays,
        quotas,
        features: FEATURES.map((key) => ({
          key,
          label: FEATURE_LABELS[key],
          enabled: features[key],
          inPlan: plan.features[key] || flags.grants[key] === true,
          optedOut: flags[key] === false,
        })),
      };
    },
  };
}
export type EntitlementService = ReturnType<typeof createEntitlementService>;
