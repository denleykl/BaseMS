import { z } from "zod";
import { WEBHOOK_EVENTS, type WebhookEndpoint } from "@/domain/types";
import { randomToken } from "@/lib/crypto";
import { NotFoundError, ValidationError } from "@/lib/errors";
import type { ServiceDeps } from "../deps";
import { assertEntitlement } from "../entitlements/entitlements";
import { assertPermission, type TenantContext } from "../tenancy/context";
import { webhookUrlProblem } from "../workers/webhookTransport";
import { appendAudit } from "./audit.service";

/** Bound into the ciphertext, so a sealed secret copied to another workspace will not open. */
export const webhookSecretContext = (organizationId: string) => `webhook:${organizationId}`;

export const createWebhookSchema = z
  .object({
    url: z.string().trim().max(2_000),
    description: z.string().trim().max(120).nullable().default(null),
    subscribedEvents: z
      .array(z.enum(WEBHOOK_EVENTS))
      .min(1, "Choose at least one event.")
      .transform((events) => [...new Set(events)]),
  })
  .strict();

export interface WebhookEndpointView {
  id: string;
  url: string;
  description: string | null;
  subscribedEvents: string[];
  active: boolean;
  createdAt: Date;
}

const view = (row: WebhookEndpoint): WebhookEndpointView => ({
  id: row.id,
  url: row.url,
  description: row.description,
  subscribedEvents: row.subscribedEvents,
  active: row.active,
  createdAt: row.createdAt,
});

export function createWebhookService(deps: ServiceDeps) {
  const { store, env, now, secretBox } = deps;
  return {
    async list(ctx: TenantContext): Promise<WebhookEndpointView[]> {
      assertPermission(ctx, "webhooks:read");
      return (await store.webhookEndpoints.list(ctx.organizationId)).map(view);
    },

    /** `signingSecret` is shown once. It is stored encrypted because we must sign with it. */
    async create(
      ctx: TenantContext,
      input: z.output<typeof createWebhookSchema>,
    ): Promise<{ endpoint: WebhookEndpointView; signingSecret: string }> {
      assertPermission(ctx, "webhooks:manage");
      const problem = webhookUrlProblem(input.url, env.WEBHOOK_ALLOW_PRIVATE_NETWORK);
      if (problem) throw new ValidationError(problem, [{ path: "url", message: problem }]);
      const signingSecret = `whsec_${randomToken(32)}`;
      const endpoint = await store.transaction(async (tx) => {
        await tx.organizations.lockForUpdate(ctx.organizationId);
        await assertEntitlement(tx, ctx.organizationId, "outboundWebhooks", { now: now() });
        await assertEntitlement(tx, ctx.organizationId, "maxWebhookEndpoints", { now: now() });
        const created = await tx.webhookEndpoints.create({
          organizationId: ctx.organizationId,
          url: input.url,
          description: input.description,
          subscribedEvents: input.subscribedEvents,
          signingSecretEncrypted: secretBox.seal(signingSecret, webhookSecretContext(ctx.organizationId)),
          active: true,
        });
        await appendAudit(tx, ctx, {
          action: "webhook.created",
          targetType: "WebhookEndpoint",
          targetId: created.id,
          after: view(created),
        });
        return created;
      });
      return { endpoint: view(endpoint), signingSecret };
    },

    async remove(ctx: TenantContext, id: string): Promise<void> {
      assertPermission(ctx, "webhooks:manage");
      await store.transaction(async (tx) => {
        const existing = await tx.webhookEndpoints.findById(ctx.organizationId, id);
        if (!existing || !(await tx.webhookEndpoints.delete(ctx.organizationId, id)))
          throw new NotFoundError("Webhook endpoint");
        await appendAudit(tx, ctx, {
          action: "webhook.deleted",
          targetType: "WebhookEndpoint",
          targetId: id,
          before: view(existing),
        });
      });
    },
  };
}
export type WebhookService = ReturnType<typeof createWebhookService>;
