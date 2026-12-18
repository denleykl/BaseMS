import { orgRoute } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { json } from "@/server/http/responses";
import { transferOwnershipSchema } from "@/server/services/membership.service";

export const POST = orgRoute({ permission: "ownership:transfer" }, async ({ app, ctx, request }) =>
  json(await app.services.members.transferOwnership(ctx, await readJson(request, transferOwnershipSchema))),
);
