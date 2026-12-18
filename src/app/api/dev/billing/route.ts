import { z } from "zod";
import { signWebhook } from "@/client/webhook-signature";
import { PLAN_CURRENCY, PLANS } from "@/domain/plans";
import { newId } from "@/lib/crypto";
import { NotFoundError } from "@/lib/errors";
import { assertDevConsole } from "@/server/dev/guard";
import { publicRoute } from "@/server/http/handler";
import { assertSameOrigin, readJson } from "@/server/http/request";
import { json } from "@/server/http/responses";

const PROVIDER = "mpesa-daraja-kit";
const schema = z
  .object({
    organizationSlug: z.string().min(1).max(60),
    planTier: z.enum(["STARTER", "PRO"]),
    variant: z.enum(["valid", "tampered", "underpaid"]),
    eventId: z.string().max(120).optional(),
  })
  .strict();

/** Signs an event the way mpesa-daraja-kit does and posts it to the real route over HTTP. */
export const POST = publicRoute(async ({ app, request }) => {
  assertDevConsole(app.env);
  assertSameOrigin(request, app.env);
  const input = await readJson(request, schema);
  const organization = await app.store.organizations.findBySlug(input.organizationSlug);
  const secret = app.env.billingWebhookSecrets.get(PROVIDER);
  if (!organization || !secret) throw new NotFoundError("Workspace or provider secret");

  const eventId = input.eventId ?? `evt_${newId()}`;
  const price = PLANS[input.planTier].priceMinor ?? 0;
  const event = {
    eventId,
    type: "payment.succeeded",
    // Derived from the id so that repeating an id repeats the payload byte for byte.
    occurredAt: new Date(Math.floor(app.now().getTime() / 86_400_000) * 86_400_000).toISOString(),
    data: {
      organizationId: organization.id,
      amountMinor: input.variant === "underpaid" ? 100 : price,
      currency: PLAN_CURRENCY,
      planTier: input.planTier,
      reference: "DEV-SIMULATED",
    },
  };
  const rawBody = JSON.stringify(event);
  const headers = signWebhook({ rawBody, secret, eventId, timestamp: Math.floor(app.now().getTime() / 1000) });
  const sentBody = input.variant === "tampered" ? rawBody.replace(`"amountMinor":${price}`, `"amountMinor":${price + 1}`) : rawBody;
  const response = await fetch(new URL(`/api/webhooks/billing/${PROVIDER}`, `http://${request.headers.get("host") ?? "localhost:3000"}`), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: sentBody,
  });
  return json({
    eventId,
    status: response.status,
    replayed: response.headers.get("idempotency-replayed") === "true",
    response: (await response.json()) as unknown,
  });
});
