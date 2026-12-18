import { describe, expect, it } from "vitest";
import { MEMBER_ROLES, type MemberRole } from "@/domain/types";
import { PERMISSIONS, roleCan, scopesCan, type Permission } from "@/server/tenancy/permissions";
import { api } from "./helpers/http";
import { useWorld } from "./helpers/world";

/** Written out by hand on purpose: it must not be derived from the code under test. */
const EXPECTED: Record<Permission, readonly MemberRole[]> = {
  "workspace:update": ["OWNER", "ADMIN"],
  "workspace:archive": ["OWNER"],
  "settings:read": ["OWNER", "ADMIN", "MEMBER", "VIEWER"],
  "settings:update": ["OWNER", "ADMIN"],
  "members:read": ["OWNER", "ADMIN", "MEMBER", "VIEWER"],
  "members:invite": ["OWNER", "ADMIN"],
  "members:update_role": ["OWNER", "ADMIN"],
  "members:remove": ["OWNER", "ADMIN"],
  "ownership:transfer": ["OWNER"],
  "records:read": ["OWNER", "ADMIN", "MEMBER", "VIEWER"],
  "records:create": ["OWNER", "ADMIN", "MEMBER"],
  "records:update": ["OWNER", "ADMIN", "MEMBER"],
  "records:delete": ["OWNER", "ADMIN"],
  "records:export": ["OWNER", "ADMIN", "MEMBER"],
  "records:import": ["OWNER", "ADMIN"],
  "records:restore": ["OWNER", "ADMIN"],
  "billing:read": ["OWNER", "ADMIN"],
  "billing:manage": ["OWNER"],
  "apikeys:read": ["OWNER", "ADMIN"],
  "apikeys:manage": ["OWNER", "ADMIN"],
  "webhooks:read": ["OWNER", "ADMIN"],
  "webhooks:manage": ["OWNER", "ADMIN"],
  "audit:read": ["OWNER", "ADMIN"],
  "audit:export": ["OWNER", "ADMIN"],
};

describe("capability matrix", () => {
  const cases = PERMISSIONS.flatMap((permission) => MEMBER_ROLES.map((role) => ({ permission, role })));
  it.each(cases)("$role / $permission", ({ permission, role }) => {
    expect(roleCan(role, permission)).toBe(EXPECTED[permission].includes(role));
  });

  it("maps API scopes to exactly their permissions", () => {
    expect(scopesCan(["records:read"], "records:read")).toBe(true);
    expect(scopesCan(["records:read"], "records:create")).toBe(false);
    expect(scopesCan(["records:write"], "records:delete")).toBe(false);
    expect(scopesCan(["bogus"], "records:read")).toBe(false);
  });
});

describe("the matrix as enforced by real routes", () => {
  const world = useWorld();
  const ok = (status: number) => status < 400;

  it("holds for every role and route", async () => {
    const team = await world.current.createTeam("matrix");
    const base = `/api/workspaces/${team.organizationId}`;
    for (const role of MEMBER_ROLES) {
      const { cookie } = team.people[role];
      const suffix = role.toLowerCase();
      const recordId = await world.current.createRecord(team, `R-${suffix}`);
      const archivedId = await world.current.createRecord(team, `A-${suffix}`);
      await api("DELETE", `${base}/records/${archivedId}`, { cookie: team.people.OWNER.cookie });

      const calls: Array<[Permission, Promise<{ status: number }>]> = [
        ["settings:read", api("GET", `${base}/settings`, { cookie })],
        ["settings:update", api("PATCH", `${base}/settings`, { cookie, body: { timezone: "Africa/Nairobi" } })],
        ["members:read", api("GET", `${base}/members`, { cookie })],
        ["members:invite", api("POST", `${base}/invitations`, { cookie, body: { email: `${suffix}@invite.test` } })],
        ["records:read", api("GET", `${base}/records`, { cookie })],
        ["records:create", api("POST", `${base}/records`, { cookie, body: { code: `N-${suffix}`, title: "New" } })],
        ["records:update", api("PATCH", `${base}/records/${recordId}`, { cookie, body: { title: "Changed" } })],
        ["records:export", api("GET", `${base}/records/export`, { cookie })],
        ["records:import", api("POST", `${base}/records/import`, { cookie, body: { csv: `code,title\nI-${suffix},x` } })],
        ["records:restore", api("POST", `${base}/records/${archivedId}/restore`, { cookie })],
        ["billing:read", api("GET", `${base}/billing`, { cookie })],
        ["apikeys:read", api("GET", `${base}/api-keys`, { cookie })],
        ["apikeys:manage", api("POST", `${base}/api-keys`, { cookie, body: { name: suffix, scopes: ["records:read"] } })],
        ["webhooks:read", api("GET", `${base}/webhooks`, { cookie })],
        ["webhooks:manage", api("POST", `${base}/webhooks`, { cookie, body: { url: "https://example.com/h", subscribedEvents: ["record.created"] } })],
        ["audit:read", api("GET", `${base}/audit-logs`, { cookie })],
        ["audit:export", api("GET", `${base}/audit-logs/export`, { cookie })],
        ["billing:manage", api("PATCH", `${base}/billing/plan`, { cookie, body: { planTier: "PRO" } })],
      ];
      for (const [permission, call] of calls) {
        const { status } = await call;
        const expected = EXPECTED[permission].includes(role);
        expect(ok(status), `${role} ${permission} -> ${status}`).toBe(expected);
        if (!expected) expect(status, `${role} ${permission}`).toBe(403);
      }
      const removed = await api("DELETE", `${base}/records/${recordId}`, { cookie });
      expect(ok(removed.status), `${role} records:delete`).toBe(EXPECTED["records:delete"].includes(role));
    }
  });

  it("does not let MEMBER archive through PATCH or bulk", async () => {
    const team = await world.current.createTeam("sneaky");
    const id = await world.current.createRecord(team, "S-1");
    const { cookie } = team.people.MEMBER;
    const base = `/api/workspaces/${team.organizationId}/records`;
    expect((await api("PATCH", `${base}/${id}`, { cookie, body: { status: "ARCHIVED" } })).status).toBe(403);
    expect((await api("POST", `${base}/bulk`, { cookie, body: { ids: [id], action: "archive" } })).status).toBe(403);
    expect((await api("POST", `${base}/bulk`, { cookie, body: { ids: [id], action: "activate" } })).status).toBe(200);
  });

  it("keeps ADMIN away from owners and owner-only actions", async () => {
    const team = await world.current.createTeam("admins");
    const { cookie } = team.people.ADMIN;
    const base = `/api/workspaces/${team.organizationId}`;
    const owner = team.people.OWNER.memberId;
    const member = team.people.MEMBER.memberId;
    expect((await api("PATCH", `${base}/members/${owner}`, { cookie, body: { role: "VIEWER" } })).status).toBe(403);
    expect((await api("DELETE", `${base}/members/${owner}`, { cookie })).status).toBe(403);
    expect((await api("PATCH", `${base}/members/${member}`, { cookie, body: { role: "OWNER" } })).status).toBe(403);
    expect((await api("POST", `${base}/transfer-ownership`, { cookie, body: { memberId: member } })).status).toBe(403);
    expect((await api("POST", `${base}/archive`, { cookie, body: { confirmSlug: "admins" } })).status).toBe(403);
    expect((await api("PATCH", `${base}/members/${member}`, { cookie, body: { role: "VIEWER" } })).status).toBe(200);
  });
});
