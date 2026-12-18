import { orgRoute } from "@/server/http/handler";
import { json } from "@/server/http/responses";

export const POST = orgRoute({ permission: "members:invite", bucket: "invites" }, async ({ app, ctx, param }) =>
  json(await app.services.invitations.resend(ctx, param("id"))),
);
