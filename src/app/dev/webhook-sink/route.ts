import { z } from "zod";
import { verifyWebhookSignature, WEBHOOK_EVENT_ID_HEADER } from "@/client/webhook-signature";
import { newId } from "@/lib/crypto";
import { assertDevConsole } from "@/server/dev/guard";
import { publicRoute, type BaseArgs } from "@/server/http/handler";
import { readRawBody } from "@/server/http/request";
import { json } from "@/server/http/responses";
import { webhookSecretContext } from "@/server/services/webhook.service";

const envelope = z.object({ organizationId: z.string() });

/** Finds the signing secrets of this workspace's endpoints that point here. */
async function candidateSecrets(app: BaseArgs["app"], rawBody: string): Promise<string[]> {
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return [];
  }
  const parsed = envelope.safeParse(body);
  if (!parsed.success) return [];
  const { organizationId } = parsed.data;
  return (await app.store.webhookEndpoints.list(organizationId))
    .filter((endpoint) => new URL(endpoint.url).pathname === "/dev/webhook-sink")
    .map((endpoint) => app.secretBox.open(endpoint.signingSecretEncrypted, webhookSecretContext(organizationId)));
}

/** A receiver that verifies signatures exactly as a customer should. */
export const POST = publicRoute(async ({ app, request }) => {
  assertDevConsole(app.env);
  const rawBody = await readRawBody(request);
  const results = (await candidateSecrets(app, rawBody)).map((secret) =>
    verifyWebhookSignature({ rawBody, headers: request.headers, secret }),
  );
  const failure = results.find((result) => !result.valid);
  const signature = results.length === 0 ? "unchecked" : results.some((result) => result.valid) ? "valid" : "invalid";
  const failing = app.webhookSink.failNext > 0;
  if (failing) app.webhookSink.failNext -= 1;
  const status = failing ? 500 : signature === "invalid" ? 401 : 200;
  app.webhookSink.record({
    id: newId(),
    receivedAt: app.now().toISOString(),
    eventId: request.headers.get(WEBHOOK_EVENT_ID_HEADER),
    signature,
    reason: signature === "invalid" && failure && !failure.valid ? failure.reason : null,
    respondedWith: status,
    body: rawBody,
  });
  return json({ received: status === 200 }, { status });
});
