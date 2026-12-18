import { z } from "zod";
import { signWebhook } from "@/client/webhook-signature";
import type { OutboxEvent } from "@/domain/types";
import { newId } from "@/lib/crypto";
import { errorMessage } from "@/lib/errors";
import { redactString } from "@/lib/redact";
import type { ServiceDeps } from "../deps";
import { notifyRoles } from "../services/notification.service";
import { EMAIL_SEAL_CONTEXT } from "../services/outbox.service";
import { webhookSecretContext } from "../services/webhook.service";
import type { WebhookTransport } from "./webhookTransport";

const emailPayload = z.object({ sealed: z.string() });
const emailContent = z.object({ subject: z.string(), text: z.string(), html: z.string() });
const smsPayload = z.object({ body: z.string() });

/** Retrying cannot help: go straight to the dead-letter queue. */
class PermanentDeliveryError extends Error {
  override name = "PermanentDeliveryError";
}

const BASE_DELAY_MS = 15_000;
const MAX_DELAY_MS = 60 * 60_000;

/** Full jitter over the upper half: 7.5-15s, 15-30s, 30-60s ... capped at one hour. */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const ceiling = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** Math.max(0, attempt - 1));
  return Math.round(ceiling / 2 + random() * (ceiling / 2));
}

export interface DispatchSummary {
  claimed: number;
  delivered: number;
  retried: number;
  deadLettered: number;
}

export interface OutboxDispatcher {
  dispatchOnce(options?: { limit?: number; ids?: string[] }): Promise<DispatchSummary>;
}

export function createOutboxDispatcher(deps: ServiceDeps, transport: WebhookTransport): OutboxDispatcher {
  const { env, store, logger, now } = deps;
  // A lease must outlive the slowest delivery, or a second worker would send it again.
  const leaseMs = Math.max(60_000, env.WEBHOOK_TIMEOUT_MS * 3);

  async function deliver(event: OutboxEvent): Promise<void> {
    switch (event.channel) {
      case "EMAIL": {
        const { sealed } = emailPayload.parse(event.payloadJson);
        const content = emailContent.parse(JSON.parse(deps.secretBox.open(sealed, EMAIL_SEAL_CONTEXT)));
        await deps.email.send({ to: event.target, idempotencyKey: event.eventId, ...content });
        return;
      }
      case "SMS": {
        const { body } = smsPayload.parse(event.payloadJson);
        await deps.sms.send({ to: event.target, body, idempotencyKey: event.eventId });
        return;
      }
      case "WEBHOOK": {
        const endpoint = event.organizationId
          ? await store.webhookEndpoints.findById(event.organizationId, event.target)
          : null;
        if (!endpoint || !endpoint.active) throw new PermanentDeliveryError("Endpoint was deleted or disabled");
        const body = JSON.stringify(event.payloadJson);
        const secret = deps.secretBox.open(endpoint.signingSecretEncrypted, webhookSecretContext(endpoint.organizationId));
        const { status } = await transport.post({
          url: endpoint.url,
          body,
          timeoutMs: env.WEBHOOK_TIMEOUT_MS,
          headers: {
            "Content-Type": "application/json",
            "User-Agent": "web-saas-base-webhooks/1",
            ...signWebhook({ rawBody: body, secret, eventId: event.eventId, timestamp: Math.floor(now().getTime() / 1000) }),
          },
        });
        if (status < 200 || status >= 300) throw new Error(`Endpoint responded ${status}`);
        return;
      }
      case "INTERNAL":
        // Seam for in-process consumers (projections, search indexing). Nothing subscribes yet.
        logger.debug({ eventType: event.eventType }, "internal outbox event");
        return;
    }
  }

  async function settleFailure(event: OutboxEvent, leaseToken: string, error: unknown): Promise<"retried" | "deadLettered"> {
    const lastError = redactString(errorMessage(error)).slice(0, 500);
    const exhausted = error instanceof PermanentDeliveryError || event.attempts >= event.maxAttempts;
    logger.warn(
      { outboxId: event.id, channel: event.channel, eventType: event.eventType, attempt: event.attempts, exhausted, reason: lastError },
      "outbox delivery failed",
    );
    if (!exhausted) {
      await store.outbox.settle(event.id, leaseToken, {
        status: "PENDING",
        lastError,
        nextAttemptAt: new Date(now().getTime() + backoffMs(event.attempts)),
      });
      return "retried";
    }
    await store.transaction(async (tx) => {
      const settled = await tx.outbox.settle(event.id, leaseToken, { status: "DEAD_LETTER", lastError });
      if (settled && event.organizationId && event.channel === "WEBHOOK")
        await notifyRoles(tx, event.organizationId, ["OWNER", "ADMIN"], {
          category: "integrations",
          title: "A webhook could not be delivered",
          body: `${event.eventType} failed after ${event.attempts} ${event.attempts === 1 ? "attempt" : "attempts"}. Fix the endpoint, then replay it.`,
          linkPath: "/app/webhooks",
        });
    });
    return "deadLettered";
  }

  return {
    async dispatchOnce({ limit = 25, ids } = {}) {
      const leaseToken = newId();
      const claimedAt = now();
      const events = await store.outbox.claim({
        now: claimedAt,
        leaseToken,
        lockedUntil: new Date(claimedAt.getTime() + leaseMs),
        limit,
        ...(ids ? { ids } : {}),
      });
      const summary: DispatchSummary = { claimed: events.length, delivered: 0, retried: 0, deadLettered: 0 };
      await Promise.all(
        events.map(async (event) => {
          try {
            await deliver(event);
          } catch (error) {
            summary[await settleFailure(event, leaseToken, error)] += 1;
            return;
          }
          await store.outbox.settle(event.id, leaseToken, { status: "DELIVERED", deliveredAt: now(), lastError: null });
          summary.delivered += 1;
        }),
      );
      return summary;
    },
  };
}
