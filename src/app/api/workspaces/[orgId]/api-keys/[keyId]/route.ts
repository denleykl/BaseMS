import { orgRoute } from "@/server/http/handler";
import { json } from "@/server/http/responses";

export const DELETE = orgRoute({ permission: "apikeys:manage" }, async ({ app, ctx, param }) =>
  json(await app.services.apiKeys.revoke(ctx, param("keyId"))),
);
