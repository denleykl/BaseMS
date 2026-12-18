import { assertDevConsole } from "@/server/dev/guard";
import { publicRoute } from "@/server/http/handler";
import { assertSameOrigin } from "@/server/http/request";
import { json, noContent } from "@/server/http/responses";

export const GET = publicRoute(async ({ app }) => {
  assertDevConsole(app.env);
  return json({ data: app.mailbox.list() });
});

export const DELETE = publicRoute(async ({ app, request }) => {
  assertDevConsole(app.env);
  assertSameOrigin(request, app.env);
  app.mailbox.clear();
  return noContent();
});
