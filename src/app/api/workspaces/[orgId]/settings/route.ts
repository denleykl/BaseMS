import { orgRoute } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { json } from "@/server/http/responses";
import { updateSettingsSchema } from "@/server/services/workspace.service";

export const GET = orgRoute({ permission: "settings:read" }, async ({ app, ctx }) =>
  json(await app.services.workspaces.getSettings(ctx)),
);

export const PATCH = orgRoute({ permission: "settings:update" }, async ({ app, ctx, request }) =>
  json(await app.services.workspaces.updateSettings(ctx, await readJson(request, updateSettingsSchema))),
);
