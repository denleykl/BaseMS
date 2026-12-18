import { z } from "zod";
import { assertDevConsole } from "@/server/dev/guard";
import { publicRoute } from "@/server/http/handler";
import { assertSameOrigin, readJson } from "@/server/http/request";
import { json, noContent } from "@/server/http/responses";

const schema = z.object({ failNext: z.number().int().min(0).max(20) }).strict();

/** Makes the sink answer 500 to the next N deliveries, to exercise retry and dead-letter. */
export const PATCH = publicRoute(async ({ app, request }) => {
  assertDevConsole(app.env);
  assertSameOrigin(request, app.env);
  app.webhookSink.failNext = (await readJson(request, schema)).failNext;
  return json({ failNext: app.webhookSink.failNext });
});

export const DELETE = publicRoute(async ({ app, request }) => {
  assertDevConsole(app.env);
  assertSameOrigin(request, app.env);
  app.webhookSink.clear();
  return noContent();
});
