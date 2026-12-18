import { orgRoute } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { json } from "@/server/http/responses";
import { createWebhookSchema } from "@/server/services/webhook.service";

export const GET = orgRoute({ permission: "webhooks:read" }, async ({ app, ctx }) =>
  json({
    data: await app.services.webhooks.list(ctx),
    deliveries: await app.services.outbox.listDeliveries(ctx),
  }),
);

export const POST = orgRoute({ permission: "webhooks:manage" }, async ({ app, ctx, request }) =>
  json(await app.services.webhooks.create(ctx, await readJson(request, createWebhookSchema)), { status: 201 }),
);
