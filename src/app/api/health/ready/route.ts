import { publicRoute } from "@/server/http/handler";
import { json } from "@/server/http/responses";

/** Readiness: the store answers. Reports up or down, never connection details. */
export const GET = publicRoute(async ({ app, meta }) => {
  try {
    await app.store.ping();
    return json({ status: "ready", checks: { store: "up" } });
  } catch (error) {
    app.logger.error({ err: error, requestId: meta.requestId }, "readiness check failed");
    return json({ status: "unavailable", checks: { store: "down" } }, { status: 503 });
  }
});
