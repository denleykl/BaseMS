import { sessionRoute } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { json } from "@/server/http/responses";
import { createWorkspaceSchema } from "@/server/services/workspace.service";

export const GET = sessionRoute({}, async ({ app, session }) =>
  json({ data: await app.services.workspaces.listForUser(session.user.id) }),
);

export const POST = sessionRoute({}, async ({ app, session, request, meta }) => {
  const input = await readJson(request, createWorkspaceSchema);
  return json(await app.services.workspaces.create(session, input, meta), { status: 201 });
});
