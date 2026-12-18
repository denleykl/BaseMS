import "server-only";
import { safeNextPath } from "@/lib/safe-path";
import { getApp } from "./app";
import { devConsoleAllowed } from "./dev/guard";

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;
export const firstParam = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? null;

export async function authPageProps(searchParams: SearchParams, fallback = "/app") {
  const params = await searchParams;
  const { env } = await getApp();
  return {
    next: safeNextPath(firstParam(params.next), fallback),
    token: firstParam(params.token),
    google: env.googleOAuth !== undefined,
    dev: devConsoleAllowed(env),
  };
}
