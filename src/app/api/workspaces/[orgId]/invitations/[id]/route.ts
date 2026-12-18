import { orgRoute } from "@/server/http/handler";
import { noContent } from "@/server/http/responses";

export const DELETE = orgRoute({ permission: "members:invite" }, async ({ app, ctx, param }) => {
  await app.services.invitations.revoke(ctx, param("id"));
  return noContent();
});
