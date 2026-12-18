import type { AppEnv } from "@/config/env";
import { NotFoundError } from "@/lib/errors";

export function devConsoleAllowed(env: Pick<AppEnv, "isProduction" | "DEV_CONSOLE_ENABLED">): boolean {
  return !env.isProduction && env.DEV_CONSOLE_ENABLED;
}

/** Every /dev page and /api/dev handler calls this; src/proxy.ts is only the first layer. */
export function assertDevConsole(env: Pick<AppEnv, "isProduction" | "DEV_CONSOLE_ENABLED">): void {
  if (!devConsoleAllowed(env)) throw new NotFoundError("Page");
}
