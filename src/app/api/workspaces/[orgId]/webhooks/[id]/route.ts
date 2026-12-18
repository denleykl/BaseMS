import { orgRoute } from "@/server/http/handler";
import { noContent } from "@/server/http/responses";

export const DELETE = orgRoute({ permission: "webhooks:manage" }, async ({ app, ctx, param }) => {
  await app.services.webhooks.remove(ctx, param("id"));
  return noContent();
});
