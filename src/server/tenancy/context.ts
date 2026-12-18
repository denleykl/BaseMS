import type { MemberRole, Organization } from "@/domain/types";
import { ForbiddenError } from "@/lib/errors";
import { roleCan, scopesCan, type Permission } from "./permissions";

export interface RequestMeta {
  requestId: string;
  ipAddress: string | null;
}

export type Actor =
  | { type: "user"; userId: string; memberId: string; role: MemberRole; name: string; email: string }
  | { type: "apiKey"; apiKeyId: string; name: string; scopes: readonly string[] }
  | { type: "system"; name: string };

declare const verified: unique symbol;

/**
 * Proof that the caller was authenticated and belongs to this workspace. The brand means
 * a service cannot be called with a hand-built object: contexts only come from
 * access.ts, which reads membership from the database on every request.
 */
export interface TenantContext {
  readonly [verified]: true;
  readonly organization: Organization;
  readonly organizationId: string;
  readonly actor: Actor;
  readonly meta: RequestMeta;
}

/** Internal to src/server/tenancy and the billing webhook, which authenticates by HMAC. */
export function createVerifiedContext(organization: Organization, actor: Actor, meta: RequestMeta): TenantContext {
  return { organization, organizationId: organization.id, actor, meta } as TenantContext;
}

export function can(ctx: TenantContext, permission: Permission): boolean {
  if (ctx.actor.type === "user") return roleCan(ctx.actor.role, permission);
  if (ctx.actor.type === "apiKey") return scopesCan(ctx.actor.scopes, permission);
  return false;
}

export function assertPermission(ctx: TenantContext, permission: Permission): void {
  if (can(ctx, permission)) return;
  if (ctx.actor.type === "apiKey")
    throw new ForbiddenError(`This API key is missing a scope for ${permission}.`, "INSUFFICIENT_SCOPE", {
      required: permission,
    });
  throw new ForbiddenError("Your role does not allow this action.", "FORBIDDEN", { required: permission });
}

export function actorUserId(ctx: TenantContext): string | null {
  return ctx.actor.type === "user" ? ctx.actor.userId : null;
}
