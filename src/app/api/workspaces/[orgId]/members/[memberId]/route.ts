import { orgRoute } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { json } from "@/server/http/responses";
import { updateMemberSchema } from "@/server/services/membership.service";

export const PATCH = orgRoute({ permission: "members:update_role" }, async ({ app, ctx, request, param }) => {
  const { role } = await readJson(request, updateMemberSchema);
  return json(await app.services.members.updateRole(ctx, param("memberId"), role));
});

/** No permission here because any member may remove themselves; the service checks the rest. */
export const DELETE = orgRoute({}, async ({ app, ctx, param }) =>
  json(await app.services.members.remove(ctx, param("memberId"))),
);
