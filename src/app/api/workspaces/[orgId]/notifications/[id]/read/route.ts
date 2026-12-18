import { orgRoute } from "@/server/http/handler";
import { json } from "@/server/http/responses";

export const PATCH = orgRoute({}, async ({ app, ctx, param }) => {
  const { id, readAt } = await app.services.notifications.markRead(ctx, param("id"));
  return json({ id, readAt });
});
