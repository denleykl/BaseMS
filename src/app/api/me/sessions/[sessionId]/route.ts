import { NotFoundError } from "@/lib/errors";
import { sessionRoute } from "@/server/http/handler";
import { noContent } from "@/server/http/responses";

export const DELETE = sessionRoute({}, async ({ app, session, param }) => {
  if (!(await app.store.sessions.deleteForUser(session.user.id, param("sessionId")))) throw new NotFoundError("Session");
  return noContent();
});
