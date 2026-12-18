import { z } from "zod";
import { sessionRoute } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { json } from "@/server/http/responses";

const schema = z.object({ organizationId: z.string().min(1).max(64) }).strict();

export const POST = sessionRoute({}, async ({ app, session, request }) => {
  const { organizationId } = await readJson(request, schema);
  return json(await app.services.workspaces.switchActive(session, organizationId));
});
