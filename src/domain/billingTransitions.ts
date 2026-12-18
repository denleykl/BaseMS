import { BILLING_PERIOD_DAYS, PLAN_CURRENCY, PLANS } from "./plans";
import type { BillingEventStatus, PlanTier, Subscription } from "./types";

export interface IncomingBillingEvent {
  eventType: string;
  occurredAt: Date;
  amountMinor: number;
  currency: string;
  planTier?: PlanTier | undefined;
  provider: string;
  reference?: string | undefined;
}

export interface BillingOutcome {
  status: BillingEventStatus;
  reason: string | null;
  patch: Partial<Omit<Subscription, "id" | "organizationId" | "createdAt" | "updatedAt">> | null;
}

const DAY_MS = 86_400_000;
const skip = (status: "IGNORED" | "REJECTED", reason: string): BillingOutcome => ({ status, reason, patch: null });

/**
 * Pure mapping from a verified payment event to a subscription change. Signed does not
 * mean sufficient: an underpaid or wrong-currency payment is recorded but unlocks nothing.
 */
export function applyBillingEvent(current: Subscription, event: IncomingBillingEvent, now: Date): BillingOutcome {
  const stale = current.lastEventAt !== null && event.occurredAt < current.lastEventAt;
  const latest = stale ? current.lastEventAt : event.occurredAt;

  switch (event.eventType) {
    case "payment.succeeded": {
      const tier = event.planTier ?? current.planTier;
      const plan = PLANS[tier];
      if (tier === "FREE") return skip("IGNORED", "No paid plan is attached to this payment");
      if (event.currency !== PLAN_CURRENCY)
        return skip("REJECTED", `Expected ${PLAN_CURRENCY}, received ${event.currency}`);
      if (plan.priceMinor === null && current.planTier !== tier)
        return skip("REJECTED", `${plan.label} is activated by an operator, not by a payment`);
      if (event.amountMinor <= 0 || (plan.priceMinor !== null && event.amountMinor < plan.priceMinor))
        return skip("REJECTED", `Amount is below the ${plan.label} price`);
      const renewing =
        current.planTier === tier && current.currentPeriodEnd !== null && current.currentPeriodEnd > now;
      const start = renewing && current.currentPeriodEnd ? current.currentPeriodEnd : now;
      return {
        status: "PROCESSED",
        reason: null,
        patch: {
          planTier: tier,
          status: "ACTIVE",
          currentPeriodStart: renewing ? current.currentPeriodStart : now,
          currentPeriodEnd: new Date(start.getTime() + BILLING_PERIOD_DAYS * DAY_MS),
          externalProvider: event.provider,
          externalRef: event.reference ?? current.externalRef,
          lastEventAt: latest,
        },
      };
    }
    case "payment.failed":
      if (current.planTier === "FREE") return skip("IGNORED", "The workspace is on the Free plan");
      if (stale) return skip("IGNORED", "A newer billing event was already applied");
      if (current.status === "CANCELLED") return skip("IGNORED", "The subscription is already cancelled");
      return { status: "PROCESSED", reason: null, patch: { status: "PAST_DUE", lastEventAt: latest } };
    case "subscription.cancelled":
      if (current.planTier === "FREE") return skip("IGNORED", "The workspace is on the Free plan");
      if (stale) return skip("IGNORED", "A newer billing event was already applied");
      return {
        status: "PROCESSED",
        reason: null,
        patch: { status: "CANCELLED", currentPeriodEnd: current.currentPeriodEnd ?? now, lastEventAt: latest },
      };
    default:
      return skip("IGNORED", `Unhandled event type ${event.eventType}`);
  }
}
