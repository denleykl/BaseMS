import { orgRoute } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { json } from "@/server/http/responses";
import { createInvitationSchema } from "@/server/services/invitation.service";

export const GET = orgRoute({ permission: "members:invite" }, async ({ app, ctx }) =>
  json({ data: await app.services.invitations.list(ctx) }),
);

export const POST = orgRoute({ permission: "members:invite", bucket: "invites" }, async ({ app, ctx, request }) =>
  json(await app.services.invitations.create(ctx, await readJson(request, createInvitationSchema)), { status: 201 }),
);
