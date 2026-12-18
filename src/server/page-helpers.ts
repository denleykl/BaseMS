import "server-only";
import { cache } from "react";
import type { z } from "zod";
import { getApp } from "./app";
import type { SearchParams } from "./auth-page";
import type { TenantContext } from "./tenancy/context";

export const roleOf = (ctx: TenantContext) => (ctx.actor.type === "user" ? ctx.actor.role : "VIEWER");

export const workspaceSettings = cache(async (ctx: TenantContext) => (await getApp()).services.workspaces.getSettings(ctx));

/** A hand-edited URL falls back to defaults instead of an error page. */
export async function pageQuery<T>(searchParams: SearchParams, schema: z.ZodType<T>): Promise<T> {
  const entries = Object.entries(await searchParams).flatMap(([key, value]) =>
    typeof value === "string" && value !== "" ? [[key, value]] : [],
  );
  const result = schema.safeParse(Object.fromEntries(entries));
  return result.success ? result.data : schema.parse({});
}

export function hrefWith(path: string, params: Record<string, string | number | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") query.set(key, String(value));
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}
