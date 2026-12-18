import { orgRoute } from "@/server/http/handler";
import { json } from "@/server/http/responses";

export const GET = orgRoute({ permission: "billing:read" }, async ({ app, ctx }) =>
  json({
    subscription: await app.services.entitlements.snapshot(ctx),
    events: await app.services.billing.listEvents(ctx),
  }),
);
