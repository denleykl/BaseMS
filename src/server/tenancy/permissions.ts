import type { ApiKeyScope, MemberRole } from "@/domain/types";

/** The single source of truth for what each role may do. */
export const PERMISSIONS = [
  "workspace:update",
  "workspace:archive",
  "settings:read",
  "settings:update",
  "members:read",
  "members:invite",
  "members:update_role",
  "members:remove",
  "ownership:transfer",
  "records:read",
  "records:create",
  "records:update",
  "records:delete",
  "records:export",
  "records:import",
  "records:restore",
  "billing:read",
  "billing:manage",
  "apikeys:read",
  "apikeys:manage",
  "webhooks:read",
  "webhooks:manage",
  "audit:read",
  "audit:export",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const VIEWER: readonly Permission[] = ["settings:read", "members:read", "records:read"];
const MEMBER: readonly Permission[] = [...VIEWER, "records:create", "records:update", "records:export"];
const ADMIN: readonly Permission[] = [
  ...MEMBER,
  "workspace:update",
  "settings:update",
  "members:invite",
  "members:update_role",
  "members:remove",
  "records:delete",
  "records:import",
  "records:restore",
  "billing:read",
  "apikeys:read",
  "apikeys:manage",
  "webhooks:read",
  "webhooks:manage",
  "audit:read",
  "audit:export",
];

export const ROLE_PERMISSIONS: Readonly<Record<MemberRole, ReadonlySet<Permission>>> = {
  OWNER: new Set(PERMISSIONS),
  ADMIN: new Set(ADMIN),
  MEMBER: new Set(MEMBER),
  VIEWER: new Set(VIEWER),
};

/** API keys get exactly what their scopes map to, regardless of who created them. */
export const SCOPE_PERMISSIONS: Readonly<Record<ApiKeyScope, readonly Permission[]>> = {
  "records:read": ["records:read"],
  "records:write": ["records:create", "records:update"],
  "records:delete": ["records:delete"],
  "billing:read": ["billing:read"],
  "audit:read": ["audit:read"],
  "members:read": ["members:read"],
};

export function roleCan(role: MemberRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

export function scopesCan(scopes: readonly string[], permission: Permission): boolean {
  return scopes.some((scope) => (SCOPE_PERMISSIONS as Record<string, readonly Permission[]>)[scope]?.includes(permission));
}

/** Only an OWNER may create, change, or remove an OWNER. */
export function canManageRole(actor: MemberRole, target: MemberRole): boolean {
  return actor === "OWNER" || (actor === "ADMIN" && target !== "OWNER");
}
