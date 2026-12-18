import { ConflictError, NotFoundError } from "@/lib/errors";
import { assertDevConsole } from "@/server/dev/guard";
import { publicRoute } from "@/server/http/handler";
import { assertSameOrigin } from "@/server/http/request";
import { json } from "@/server/http/responses";

/** Workbench-only: crosses workspaces. Real users replay through /api/workspaces/[orgId]/outbox. */
export const POST = publicRoute(async ({ app, request, param }) => {
  assertDevConsole(app.env);
  assertSameOrigin(request, app.env);
  const row = (await app.store.outbox.listAllForDevConsole(500)).find((event) => event.id === param("id"));
  if (!row?.organizationId) throw new NotFoundError("Workspace outbox event");
  const queued = await app.store.outbox.requeue(row.organizationId, row.id, ["DEAD_LETTER", "DELIVERED"], app.now());
  if (!queued) throw new ConflictError("ALREADY_QUEUED", "This event is already queued.");
  return json({ id: queued.id, status: queued.status }, { status: 202 });
});
