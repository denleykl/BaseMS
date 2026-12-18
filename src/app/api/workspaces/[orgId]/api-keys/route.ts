import { orgRoute } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { json } from "@/server/http/responses";
import { createApiKeySchema } from "@/server/services/apiKey.service";

export const GET = orgRoute({ permission: "apikeys:read" }, async ({ app, ctx }) =>
  json({ data: await app.services.apiKeys.list(ctx) }),
);

/** The response is the only place the plaintext secret ever appears. */
export const POST = orgRoute({ permission: "apikeys:manage" }, async ({ app, ctx, request }) =>
  json(await app.services.apiKeys.create(ctx, await readJson(request, createApiKeySchema)), { status: 201 }),
);
