import { z } from "zod";
import { orgRoute } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { json } from "@/server/http/responses";

const schema = z.object({ confirmSlug: z.string().min(1).max(60) }).strict();

export const POST = orgRoute({ permission: "workspace:archive" }, async ({ app, ctx, request }) => {
  const { confirmSlug } = await readJson(request, schema);
  return json(await app.services.workspaces.archive(ctx, confirmSlug));
});
