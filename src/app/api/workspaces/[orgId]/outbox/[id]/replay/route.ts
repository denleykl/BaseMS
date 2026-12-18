import { orgRoute } from "@/server/http/handler";
import { json } from "@/server/http/responses";

export const POST = orgRoute({ permission: "webhooks:manage" }, async ({ app, ctx, param }) =>
  json(await app.services.outbox.replay(ctx, param("id")), { status: 202 }),
);
