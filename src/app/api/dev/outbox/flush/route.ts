import { assertDevConsole } from "@/server/dev/guard";
import { publicRoute } from "@/server/http/handler";
import { assertSameOrigin } from "@/server/http/request";
import { json } from "@/server/http/responses";

export const POST = publicRoute(async ({ app, request }) => {
  assertDevConsole(app.env);
  assertSameOrigin(request, app.env);
  return json(await app.dispatcher.dispatchOnce({ limit: 100 }));
});
