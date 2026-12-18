import type { Insert, StoreRepositories } from "@/db/store.interface";
import type { OutboxEvent, WebhookEventType } from "@/domain/types";
import { newId } from "@/lib/crypto";
import { ConflictError, NotFoundError } from "@/lib/errors";
import { toJsonValue } from "@/lib/json";
import type { ServiceDeps } from "../deps";
import { assertEntitlement, loadEntitlements } from "../entitlements/entitlements";
import type { EmailContent } from "../notifications/templates";
import { assertPermission, type TenantContext } from "../tenancy/context";
import type { OutboxDispatcher } from "../workers/outboxDispatcher";
import { appendAudit } from "./audit.service";

/** AAD for sealed email bodies, which carry live invite and reset links. */
export const EMAIL_SEAL_CONTEXT = "outbox:email";

function outboxRow(
  deps: ServiceDeps,
  row: Pick<OutboxEvent, "organizationId" | "channel" | "eventType" | "target" | "payloadJson"> & { eventId: string },
): Insert<OutboxEvent> {
  return {
    ...row,
    status: "PENDING",
    attempts: 0,
    maxAttempts: deps.env.OUTBOX_MAX_ATTEMPTS,
    nextAttemptAt: deps.now(),
    leaseToken: null,
    lockedUntil: null,
    lastError: null,
    deliveredAt: null,
  };
}

/** Queues an email in the caller's transaction. Returns the row id for `dispatchSoon`. */
export async function enqueueEmail(
  deps: ServiceDeps,
  tx: StoreRepositories,
  input: { organizationId: string | null; to: string; eventType: string; content: EmailContent },
): Promise<string> {
  const eventId = `eml_${newId()}`;
  const [row] = await tx.outbox.enqueue([
    outboxRow(deps, {
      eventId,
      organizationId: input.organizationId,
      channel: "EMAIL",
      eventType: input.eventType,
      target: input.to,
      payloadJson: {
        subject: input.content.subject,
        sealed: deps.secretBox.seal(JSON.stringify(input.content), EMAIL_SEAL_CONTEXT),
      },
    }),
  ]);
  if (!row) throw new Error("Outbox insert returned no row");
  return row.id;
}

/** One outbox row per subscribed endpoint, each with its own event id. */
export async function emitWebhookEvent(
  deps: ServiceDeps,
  tx: StoreRepositories,
  organizationId: string,
  type: WebhookEventType,
  data: object,
): Promise<void> {
  const endpoints = await tx.webhookEndpoints.listSubscribed(organizationId, type);
  if (endpoints.length === 0) return;
  const { features } = await loadEntitlements(tx, organizationId, deps.now());
  if (!features.outboundWebhooks) return;
  await tx.outbox.enqueue(
    endpoints.map((endpoint) => {
      const eventId = `evt_${newId()}`;
      return outboxRow(deps, {
        eventId,
        organizationId,
        channel: "WEBHOOK",
        eventType: type,
        target: endpoint.id,
        payloadJson: toJsonValue({ id: eventId, type, createdAt: deps.now(), organizationId, data }),
      });
    }),
  );
}

export interface DeliveryView {
  id: string;
  eventId: string;
  eventType: string;
  endpointId: string;
  status: OutboxEvent["status"];
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: Date;
  lastError: string | null;
  deliveredAt: Date | null;
  createdAt: Date;
}

export function toDeliveryView(row: OutboxEvent): DeliveryView {
  return {
    id: row.id,
    eventId: row.eventId,
    eventType: row.eventType,
    endpointId: row.target,
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    nextAttemptAt: row.nextAttemptAt,
    lastError: row.lastError,
    deliveredAt: row.deliveredAt,
    createdAt: row.createdAt,
  };
}

export function createOutboxService(deps: ServiceDeps, dispatcher: OutboxDispatcher) {
  const { store, now } = deps;
  return {
    /** Sends just-committed notifications without waiting for the worker, which stays the safety net. */
    dispatchSoon(ids: string[]): void {
      if (!deps.env.OUTBOX_INLINE_NOTIFICATIONS || ids.length === 0) return;
      deps.runInBackground("outbox.dispatchSoon", async () => {
        await dispatcher.dispatchOnce({ ids, limit: ids.length });
      });
    },

    async listDeliveries(ctx: TenantContext, limit = 50): Promise<DeliveryView[]> {
      assertPermission(ctx, "webhooks:read");
      return (await store.outbox.list(ctx.organizationId, { channel: "WEBHOOK", limit })).map(toDeliveryView);
    },

    /** Re-sends a delivered or dead-lettered webhook with the same event id, so receivers can dedupe. */
    async replay(ctx: TenantContext, id: string): Promise<DeliveryView> {
      assertPermission(ctx, "webhooks:manage");
      return store.transaction(async (tx) => {
        const existing = await tx.outbox.findById(ctx.organizationId, id);
        if (!existing || existing.channel !== "WEBHOOK") throw new NotFoundError("Delivery");
        await assertEntitlement(tx, ctx.organizationId, "outboundWebhooks", { now: now() });
        const row = await tx.outbox.requeue(ctx.organizationId, id, ["DEAD_LETTER", "DELIVERED"], now());
        if (!row) throw new ConflictError("ALREADY_QUEUED", "This delivery is already queued.");
        await appendAudit(tx, ctx, {
          action: "webhook.replayed",
          targetType: "OutboxEvent",
          targetId: id,
          before: { status: existing.status, attempts: existing.attempts },
          after: { status: row.status, eventType: row.eventType },
        });
        return toDeliveryView(row);
      });
    },
  };
}
export type OutboxService = ReturnType<typeof createOutboxService>;
