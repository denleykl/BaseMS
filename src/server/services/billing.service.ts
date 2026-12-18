import { z } from "zod";
import { verifyWebhookSignature } from "@/client/webhook-signature";
import { isUniqueConstraintError } from "@/db/store.interface";
import { applyBillingEvent } from "@/domain/billingTransitions";
import { BILLING_PERIOD_DAYS, PLANS } from "@/domain/plans";
import { PLAN_TIERS, type BillingEvent, type BillingEventStatus, type PlanTier } from "@/domain/types";
import { sha256Hex } from "@/lib/crypto";
import { AppError, ConflictError, ForbiddenError, NotFoundError, UnauthenticatedError, ValidationError } from "@/lib/errors";
import { canonicalJson, toJsonValue, type JsonValue } from "@/lib/json";
import { formatMinor, MAX_INT32 } from "@/lib/money";
import type { ServiceDeps } from "../deps";
import { assertPermission, createVerifiedContext, type RequestMeta, type TenantContext } from "../tenancy/context";
import { appendAudit } from "./audit.service";
import { notifyRoles } from "./notification.service";
import { emitWebhookEvent } from "./outbox.service";

export const changePlanSchema = z.object({ planTier: z.enum(PLAN_TIERS) }).strict();

/** Body of POST /api/webhooks/billing/[provider]. Documented in docs/MPESA_INTEGRATION.md. */
export const billingWebhookSchema = z.object({
  eventId: z.string().min(1).max(120),
  type: z.string().min(1).max(80),
  occurredAt: z.iso.datetime({ offset: true }),
  data: z.object({
    organizationId: z.string().min(1).max(64),
    amountMinor: z.int("amountMinor must be an integer number of minor units").min(0).max(MAX_INT32),
    currency: z.string().regex(/^[A-Z]{3}$/, "currency must be a 3-letter ISO 4217 code"),
    planTier: z.enum(PLAN_TIERS).optional(),
    reference: z.string().max(120).optional(),
  }),
});

export interface BillingEventView {
  id: string;
  provider: string;
  eventType: string;
  amountMinor: number;
  amountLabel: string;
  currency: string;
  status: BillingEventStatus;
  statusReason: string | null;
  processedAt: Date | null;
  createdAt: Date;
}

const toView = (event: BillingEvent): BillingEventView => ({
  id: event.id,
  provider: event.provider,
  eventType: event.eventType,
  amountMinor: event.amountMinor,
  amountLabel: formatMinor(event.amountMinor, event.currency),
  currency: event.currency,
  status: event.status,
  statusReason: event.statusReason,
  processedAt: event.processedAt,
  createdAt: event.createdAt,
});

export interface BillingWebhookResult {
  replayed: boolean;
  body: { received: true; eventId: string; status: BillingEventStatus; reason: string | null };
}

export function createBillingService(deps: ServiceDeps) {
  const { store, env, now } = deps;

  return {
    async listEvents(ctx: TenantContext, limit = 50): Promise<BillingEventView[]> {
      assertPermission(ctx, "billing:read");
      return (await store.billingEvents.list(ctx.organizationId, limit)).map(toView);
    },

    /**
     * Manual plan change for development and operators. Off in production unless
     * BILLING_MANUAL_PLAN_CHANGES=true, because it upgrades without a payment.
     */
    async changePlan(ctx: TenantContext, planTier: PlanTier): Promise<{ planTier: PlanTier }> {
      assertPermission(ctx, "billing:manage");
      if (!env.BILLING_MANUAL_PLAN_CHANGES)
        throw new ForbiddenError("Plans change when a payment is received.", "MANUAL_BILLING_DISABLED");
      return store.transaction(async (tx) => {
        await tx.organizations.lockForUpdate(ctx.organizationId);
        const current = await tx.subscriptions.findByOrganization(ctx.organizationId);
        if (!current) throw new NotFoundError("Subscription");
        const paid = PLANS[planTier].priceMinor !== 0;
        await tx.subscriptions.update(ctx.organizationId, {
          planTier,
          status: "ACTIVE",
          currentPeriodStart: now(),
          currentPeriodEnd: paid ? new Date(now().getTime() + BILLING_PERIOD_DAYS * 86_400_000) : null,
        });
        await appendAudit(tx, ctx, {
          action: "billing.plan_changed",
          targetType: "Subscription",
          targetId: current.id,
          before: { planTier: current.planTier, status: current.status },
          after: { planTier, status: "ACTIVE", source: "manual" },
        });
        await emitWebhookEvent(deps, tx, ctx.organizationId, "subscription.updated", { planTier, status: "ACTIVE" });
        return { planTier };
      });
    },

    /**
     * Verify the raw bytes, then parse. The dedupe key comes from the signed body, never
     * from the X-Webhook-Event-Id header, because the signature does not cover headers: a
     * captured request could otherwise be replayed inside the window under a new id.
     */
    async ingestWebhook(
      provider: string,
      rawBody: string,
      headers: Headers,
      meta: RequestMeta,
    ): Promise<BillingWebhookResult> {
      const secret = env.billingWebhookSecrets.get(provider);
      if (!secret) throw new NotFoundError("Billing provider");
      const check = verifyWebhookSignature({
        rawBody,
        headers,
        secret,
        toleranceSeconds: env.WEBHOOK_REPLAY_WINDOW_SECONDS,
        now: Math.floor(now().getTime() / 1000),
      });
      if (!check.valid) {
        deps.logger.warn({ provider, reason: check.reason, requestId: meta.requestId }, "billing webhook rejected");
        throw new UnauthenticatedError("The webhook signature is not valid.", "INVALID_SIGNATURE");
      }

      let json: JsonValue;
      try {
        json = JSON.parse(rawBody) as JsonValue;
      } catch {
        throw new ValidationError("The body is not valid JSON.");
      }
      const parsed = billingWebhookSchema.safeParse(json);
      if (!parsed.success)
        throw new ValidationError(
          "The event does not match the expected shape.",
          parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
        );
      const event = parsed.data;
      if (event.eventId !== check.eventId)
        throw new ValidationError("eventId must equal the X-Webhook-Event-Id header.");

      const dedupeKey = `${provider}:${event.eventId}`;
      const payloadHash = sha256Hex(canonicalJson(json));
      const replay = async (): Promise<BillingWebhookResult | null> => {
        const seen = await store.billingEvents.findByDedupeKey(dedupeKey);
        if (!seen) return null;
        if (seen.payloadHash !== payloadHash)
          throw new ConflictError("IDEMPOTENCY_CONFLICT", "This event id was already used with a different payload.");
        return {
          replayed: true,
          body: { received: true, eventId: event.eventId, status: seen.status, reason: seen.statusReason },
        };
      };
      const earlier = await replay();
      if (earlier) return earlier;

      try {
        return await store.transaction(async (tx) => {
          const organization = await tx.organizations.lockForUpdate(event.data.organizationId);
          const subscription = organization && (await tx.subscriptions.findByOrganization(organization.id));
          if (!organization || !subscription)
            throw new AppError(422, "UNKNOWN_ORGANIZATION", "No workspace matches data.organizationId.");

          const outcome = applyBillingEvent(
            subscription,
            {
              eventType: event.type,
              occurredAt: new Date(event.occurredAt),
              amountMinor: event.data.amountMinor,
              currency: event.data.currency,
              planTier: event.data.planTier,
              provider,
              reference: event.data.reference,
            },
            now(),
          );
          const ledger = await tx.billingEvents.create({
            organizationId: organization.id,
            dedupeKey,
            payloadHash,
            provider,
            eventType: event.type,
            amountMinor: event.data.amountMinor,
            currency: event.data.currency,
            status: outcome.status,
            statusReason: outcome.reason,
            rawPayload: toJsonValue(json),
            processedAt: now(),
          });
          const ctx = createVerifiedContext(organization, { type: "system", name: `billing:${provider}` }, meta);
          if (outcome.patch) {
            const updated = await tx.subscriptions.update(organization.id, outcome.patch);
            await appendAudit(tx, ctx, {
              action: "billing.subscription_updated",
              targetType: "Subscription",
              targetId: subscription.id,
              before: { planTier: subscription.planTier, status: subscription.status },
              after: {
                planTier: updated?.planTier,
                status: updated?.status,
                currentPeriodEnd: updated?.currentPeriodEnd,
                billingEventId: ledger.id,
              },
            });
            await emitWebhookEvent(deps, tx, organization.id, "subscription.updated", {
              planTier: updated?.planTier,
              status: updated?.status,
            });
          }
          if (outcome.status !== "IGNORED")
            await notifyRoles(tx, organization.id, ["OWNER", "ADMIN"], {
              category: "billing",
              title:
                outcome.status === "REJECTED"
                  ? "A payment needs attention"
                  : event.type === "payment.succeeded"
                    ? "Payment received"
                    : event.type === "payment.failed"
                      ? "A payment failed"
                      : "Subscription updated",
              body:
                outcome.reason ??
                (event.type === "payment.succeeded"
                  ? `${formatMinor(event.data.amountMinor, event.data.currency)} via ${provider}.`
                  : `Reported by ${provider}.`),
              linkPath: "/app/billing",
            });
          return {
            replayed: false,
            body: { received: true, eventId: event.eventId, status: outcome.status, reason: outcome.reason },
          };
        });
      } catch (error) {
        // Two deliveries raced: the other one committed first.
        if (isUniqueConstraintError(error)) {
          const winner = await replay();
          if (winner) return winner;
        }
        throw error;
      }
    },
  };
}
export type BillingService = ReturnType<typeof createBillingService>;
