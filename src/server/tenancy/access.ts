import { NotFoundError, UnauthenticatedError } from "@/lib/errors";
import type { AuthSession } from "../auth/provider";
import type { App } from "../container";
import { assertPermission, createVerifiedContext, type RequestMeta, type TenantContext } from "./context";
import type { Permission } from "./permissions";

/**
 * Framework-free access checks. Route handlers use them through src/server/http/handler.ts,
 * pages through src/server/page-context.ts. Nothing else may create a user context.
 */
export async function resolveSession(app: App, headers: Headers): Promise<AuthSession> {
  const session = await app.auth.getSession(headers);
  if (!session) throw new UnauthenticatedError();
  return session;
}

/**
 * Non-members get the same 404 as a workspace that does not exist, so ids cannot be
 * probed. Membership is read from the database every time, never from the session.
 */
export async function resolveOrgContext(
  app: App,
  session: AuthSession,
  organizationId: string,
  meta: RequestMeta,
  permission?: Permission,
): Promise<TenantContext> {
  const member = await app.store.members.findByUser(organizationId, session.user.id);
  const organization = member ? await app.store.organizations.findById(organizationId) : null;
  if (!member || !organization || organization.archivedAt) throw new NotFoundError("Workspace");
  const ctx = createVerifiedContext(
    organization,
    {
      type: "user",
      userId: session.user.id,
      memberId: member.id,
      role: member.role,
      name: session.user.name,
      email: session.user.email,
    },
    meta,
  );
  if (permission) assertPermission(ctx, permission);
  return ctx;
}
