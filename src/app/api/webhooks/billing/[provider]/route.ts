import { enforceLimit, publicRoute } from "@/server/http/handler";
import { readRawBody } from "@/server/http/request";
import { json } from "@/server/http/responses";

/** Authenticated by HMAC over the raw body, so no cookie, Origin, or API-key check applies. */
export const POST = publicRoute(async ({ app, request, meta, param }) => {
  const provider = param("provider");
  await enforceLimit(app, "inboundWebhook", `${provider}:${meta.ipAddress ?? "unknown"}`);
  const rawBody = await readRawBody(request);
  const result = await app.services.billing.ingestWebhook(provider, rawBody, request.headers, meta);
  return json(result.body, { headers: result.replayed ? { "Idempotency-Replayed": "true" } : {} });
});
