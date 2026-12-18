import "server-only";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { isAppError } from "@/lib/errors";
import { getApp } from "./app";
import type { AuthSession } from "./auth/provider";
import { requestMeta } from "./http/request";
import { resolveOrgContext, resolveSession } from "./tenancy/access";
import { can, type TenantContext } from "./tenancy/context";
import type { Permission } from "./tenancy/permissions";

/** Server Components and Server Actions: the session, or a redirect to sign-in. */
export const requireSession = cache(async (): Promise<AuthSession> => {
  const app = await getApp();
  try {
    return await resolveSession(app, await headers());
  } catch (error) {
    if (isAppError(error) && error.status === 401) redirect("/sign-in");
    throw error;
  }
});

/** Server Components and Server Actions: a verified workspace context, or a 404. */
export const requireOrgContext = cache(
  async (organizationId: string, permission?: Permission): Promise<TenantContext> => {
    const session = await requireSession();
    const app = await getApp();
    try {
      return await resolveOrgContext(app, session, organizationId, requestMeta(await headers(), app.env), permission);
    } catch (error) {
      if (isAppError(error) && (error.status === 404 || error.status === 403)) notFound();
      throw error;
    }
  },
);

/** The active workspace, falling back to the first membership, or /onboarding when there is none. */
export const requireActiveWorkspace = cache(async (): Promise<TenantContext> => {
  const session = await requireSession();
  const app = await getApp();
  const memberships = await app.store.members.listForUser(session.user.id);
  const active =
    memberships.find((membership) => membership.organizationId === session.session.activeOrganizationId) ??
    memberships[0];
  if (!active) redirect("/onboarding");
  return requireOrgContext(active.organizationId);
});

/** For pages some roles cannot open: `allowed` is false rather than a 404, so the page can explain. */
export async function requirePage(permission: Permission): Promise<{ ctx: TenantContext; allowed: boolean }> {
  const ctx = await requireActiveWorkspace();
  return { ctx, allowed: can(ctx, permission) };
}
