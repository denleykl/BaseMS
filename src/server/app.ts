import "server-only";
import { after } from "next/server";
import { createApp, type App } from "./container";

/**
 * One App per process. Kept on globalThis because Next.js compiles route handlers and
 * pages into separate module graphs, which must share the memory store and pg pool.
 */
const holder = globalThis as typeof globalThis & { __webSaasBaseApp?: Promise<App> | undefined };

export function getApp(): Promise<App> {
  holder.__webSaasBaseApp ??= createApp({ runInBackground: (task) => after(task) }).catch((error: unknown) => {
    holder.__webSaasBaseApp = undefined;
    throw error;
  });
  return holder.__webSaasBaseApp;
}

/** Tests only: swaps in an isolated app. */
export function setApp(app: App | null): void {
  holder.__webSaasBaseApp = app ? Promise.resolve(app) : undefined;
}
