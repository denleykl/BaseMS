import { sessionRoute } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { json } from "@/server/http/responses";
import { acceptInvitationSchema } from "@/server/services/invitation.service";

export const POST = sessionRoute({ bucket: "invites" }, async ({ app, session, request, meta }) => {
  const { token } = await readJson(request, acceptInvitationSchema);
  return json(await app.services.invitations.accept(session, token, meta));
});
