import "dotenv/config";
import { createApp } from "../container";

/**
 * Long-running outbox worker: `npm run worker`. Needs DATA_DRIVER=postgres, because the
 * memory store lives inside the web process. Safe to run more than one.
 */
async function main(): Promise<void> {
  const app = await createApp();
  const { env, logger, dispatcher } = app;
  if (env.DATA_DRIVER !== "postgres")
    throw new Error("The worker needs DATA_DRIVER=postgres. With the memory store, use /dev to send what is due.");
  const stop = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => stop.abort());
  logger.info({ pollMs: env.OUTBOX_POLL_MS }, "outbox worker started");

  let nextCleanup = 0;
  while (!stop.signal.aborted) {
    let claimed = 0;
    try {
      const summary = await dispatcher.dispatchOnce();
      claimed = summary.claimed;
      if (claimed > 0) logger.info(summary, "outbox batch");
      if (Date.now() >= nextCleanup) {
        await app.store.idempotency.deleteExpired(app.now());
        nextCleanup = Date.now() + 60 * 60_000;
      }
    } catch (error) {
      logger.error({ err: error }, "outbox batch failed");
    }
    if (claimed > 0) continue;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, env.OUTBOX_POLL_MS);
      stop.signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
    });
  }
  await app.close();
  logger.info("outbox worker stopped");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
