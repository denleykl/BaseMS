import { describe, expect, it } from "vitest";
import { API_KEY_SCOPES } from "@/domain/types";
import { api, routePaths } from "./helpers/http";
import { useWorld } from "./helpers/world";

describe("cross-tenant isolation", () => {
  const world = useWorld();

  async function setup() {
    const { createTeam, createRecord, createApiKey, contextFor, app } = world.current;
    const a = await createTeam("tenant-a");
    const b = await createTeam("tenant-b");
    const recordB = await createRecord(b, "SECRET-B");
    const archivedB = await createRecord(b, "ARCHIVED-B");
    await api("DELETE", `/api/workspaces/${b.organizationId}/records/${archivedB}`, { cookie: b.people.OWNER.cookie });
    const keyB = await createApiKey(b, ["records:read"]);
    const ctxB = await contextFor(b, "OWNER");
    const { endpoint } = await app.services.webhooks.create(ctxB, {
      url: "https://example.com/b",
      description: null,
      subscribedEvents: ["record.created"],
    });
    await createRecord(b, "TRIGGER-B");
    const [delivery] = await app.services.outbox.listDeliveries(ctxB);
    const invitation = await app.services.invitations.create(ctxB, { email: "someone@else.test", role: "MEMBER" });
    await app.store.notifications.createMany([
      { organizationId: b.organizationId, userId: b.people.ADMIN.userId, category: "team", title: "t", body: "b", linkPath: null, readAt: null },
    ]);
    const { items } = await app.services.notifications.list(
      await contextFor(b, "ADMIN"),
      {},
      { page: 1, pageSize: 10 },
    );
    return { a, b, recordB, archivedB, keyB, endpoint, delivery, invitation, notificationB: items[0]?.id ?? "none" };
  }

  it("gives Org A's owner a 404 on every Org B route", async () => {
    const s = await setup();
    const { cookie } = s.a.people.OWNER;
    const b = `/api/workspaces/${s.b.organizationId}`;
    const attempts: Array<["GET" | "POST" | "PATCH" | "DELETE", string, unknown?]> = [
      ["GET", `${b}/settings`],
      ["PATCH", `${b}/settings`, { displayName: "Taken over" }],
      ["POST", `${b}/archive`, { confirmSlug: "tenant-b" }],
      ["GET", `${b}/members`],
      ["PATCH", `${b}/members/${s.b.people.MEMBER.memberId}`, { role: "ADMIN" }],
      ["DELETE", `${b}/members/${s.b.people.MEMBER.memberId}`],
      ["POST", `${b}/transfer-ownership`, { memberId: s.b.people.ADMIN.memberId }],
      ["GET", `${b}/invitations`],
      ["POST", `${b}/invitations`, { email: "x@y.test" }],
      ["POST", `${b}/invitations/${s.invitation.id}/resend`],
      ["DELETE", `${b}/invitations/${s.invitation.id}`],
      ["GET", `${b}/records`],
      ["POST", `${b}/records`, { code: "X", title: "X" }],
      ["GET", `${b}/records/${s.recordB}`],
      ["PATCH", `${b}/records/${s.recordB}`, { title: "X" }],
      ["DELETE", `${b}/records/${s.recordB}`],
      ["POST", `${b}/records/${s.archivedB}/restore`],
      ["POST", `${b}/records/bulk`, { ids: [s.recordB], action: "archive" }],
      ["POST", `${b}/records/import`, { csv: "code,title\nX,X" }],
      ["GET", `${b}/records/export`],
      ["GET", `${b}/billing`],
      ["PATCH", `${b}/billing/plan`, { planTier: "FREE" }],
      ["GET", `${b}/api-keys`],
      ["POST", `${b}/api-keys`, { name: "steal", scopes: ["records:read"] }],
      ["DELETE", `${b}/api-keys/${s.keyB.id}`],
      ["GET", `${b}/webhooks`],
      ["POST", `${b}/webhooks`, { url: "https://evil.test", subscribedEvents: ["record.created"] }],
      ["DELETE", `${b}/webhooks/${s.endpoint.id}`],
      ["POST", `${b}/outbox/${s.delivery?.id}/replay`],
      ["GET", `${b}/notifications`],
      ["POST", `${b}/notifications/read-all`],
      ["PATCH", `${b}/notifications/${s.notificationB}/read`],
      ["GET", `${b}/audit-logs`],
      ["GET", `${b}/audit-logs/export`],
    ];
    for (const [method, path, body] of attempts) {
      const response = await api(method, path, { cookie, ...(body === undefined ? {} : { body }) });
      expect(response.status, `${method} ${path}`).toBe(404);
      expect(response.text).not.toMatch(/SECRET-B|tenant-b\.test/);
    }
    // Every route file under [orgId] must appear above, so a new route cannot skip this test.
    const covered = new Set(
      attempts.map(([, path]) =>
        path.replace(s.b.organizationId, "[orgId]").split("/").map((part) => (part.length > 30 ? "[]" : part)).join("/"),
      ),
    );
    const declared = routePaths
      .filter((path) => path.includes("[orgId]"))
      .map((path) => path.replace(/\[(?!orgId)\w+\]/g, "[]"));
    for (const path of declared) expect([...covered], path).toContain(path);
  });

  it("refuses Org B ids smuggled through Org A's own URLs", async () => {
    const s = await setup();
    const { cookie } = s.a.people.OWNER;
    const a = `/api/workspaces/${s.a.organizationId}`;
    for (const [method, path, body] of [
      ["GET", `${a}/records/${s.recordB}`],
      ["PATCH", `${a}/records/${s.recordB}`, { title: "X" }],
      ["DELETE", `${a}/records/${s.recordB}`],
      ["POST", `${a}/records/${s.archivedB}/restore`],
      ["PATCH", `${a}/members/${s.b.people.MEMBER.memberId}`, { role: "VIEWER" }],
      ["DELETE", `${a}/members/${s.b.people.MEMBER.memberId}`],
      ["POST", `${a}/transfer-ownership`, { memberId: s.b.people.ADMIN.memberId }],
      ["POST", `${a}/invitations/${s.invitation.id}/resend`],
      ["DELETE", `${a}/invitations/${s.invitation.id}`],
      ["DELETE", `${a}/api-keys/${s.keyB.id}`],
      ["DELETE", `${a}/webhooks/${s.endpoint.id}`],
      ["POST", `${a}/outbox/${s.delivery?.id}/replay`],
      ["PATCH", `${a}/notifications/${s.notificationB}/read`],
    ] as Array<["GET" | "POST" | "PATCH" | "DELETE", string, unknown?]>) {
      const response = await api(method, path, { cookie, ...(body === undefined ? {} : { body }) });
      expect(response.status, `${method} ${path}`).toBe(404);
    }
    const bulk = await api("POST", `${a}/records/bulk`, { cookie, body: { ids: [s.recordB], action: "archive" } });
    expect(bulk.body).toMatchObject({ updated: 0, skipped: [{ id: s.recordB, reason: "Not found" }] });
    const untouched = await world.current.app.store.records.findById(s.b.organizationId, s.recordB);
    expect(untouched).toMatchObject({ title: "Record SECRET-B", status: "DRAFT" });
  });

  it("confines an Org A API key to Org A, even when told otherwise", async () => {
    const s = await setup();
    const { secret } = await world.current.createApiKey(s.a, [...API_KEY_SCOPES]);
    const apiKey = secret;
    await world.current.createRecord(s.a, "MINE-A");

    const list = await api("GET", `/api/v1/records?organizationId=${s.b.organizationId}&archived=include`, { apiKey });
    expect(list.body.data.map((row) => row.code)).toEqual(["MINE-A"]);
    expect((await api("GET", `/api/v1/records/${s.recordB}`, { apiKey })).status).toBe(404);
    expect((await api("PATCH", `/api/v1/records/${s.recordB}`, { apiKey, body: { title: "X" } })).status).toBe(404);
    expect((await api("DELETE", `/api/v1/records/${s.recordB}`, { apiKey })).status).toBe(404);
    const smuggled = await api("POST", "/api/v1/records", {
      apiKey,
      body: { code: "X", title: "X", organizationId: s.b.organizationId },
    });
    expect(smuggled.status).toBe(400);
    const audit = await api("GET", "/api/v1/audit-logs?pageSize=100", { apiKey });
    expect(audit.status).toBe(200);
    expect(audit.text).not.toContain("SECRET-B");
    expect((await api("GET", "/api/v1/me", { apiKey })).body.organization.id).toBe(s.a.organizationId);
    // An API key is not a session: it opens nothing under /api/workspaces.
    expect((await api("GET", `/api/workspaces/${s.a.organizationId}/records`, { apiKey })).status).toBe(401);
  });

  it("does not switch to a workspace the user does not belong to", async () => {
    const s = await setup();
    const { cookie } = s.a.people.OWNER;
    const denied = await api("POST", "/api/workspaces/switch", { cookie, body: { organizationId: s.b.organizationId } });
    expect(denied.status).toBe(404);
    const session = await world.current.app.auth.getSession(new Headers({ cookie }));
    expect(session?.session.activeOrganizationId).toBe(s.a.organizationId);
    const mine = await api("GET", "/api/workspaces", { cookie });
    expect(mine.body.data.map((row) => row.slug)).toEqual(["tenant-a"]);
  });

  it("requires a session everywhere and blocks cross-site writes", async () => {
    const s = await setup();
    const base = `/api/workspaces/${s.b.organizationId}`;
    expect((await api("GET", `${base}/records`)).status).toBe(401);
    expect((await api("GET", "/api/v1/records")).status).toBe(401);
    const { cookie } = s.b.people.OWNER;
    const body = { code: "CSRF", title: "CSRF" };
    const foreign = await api("POST", `${base}/records`, { cookie, body, origin: "https://evil.test" });
    expect(foreign.status).toBe(403);
    expect(foreign.body.error.code).toBe("CSRF_REJECTED");
    expect((await api("POST", `${base}/records`, { cookie, body, origin: null })).status).toBe(403);
  });

  it("drops access the moment a member is removed or the workspace is archived", async () => {
    const s = await setup();
    const base = `/api/workspaces/${s.b.organizationId}`;
    const { cookie } = s.b.people.MEMBER;
    expect((await api("GET", `${base}/records`, { cookie })).status).toBe(200);
    await api("DELETE", `${base}/members/${s.b.people.MEMBER.memberId}`, { cookie: s.b.people.OWNER.cookie });
    expect((await api("GET", `${base}/records`, { cookie })).status).toBe(404);

    const owner = s.b.people.OWNER.cookie;
    expect((await api("POST", `${base}/archive`, { cookie: owner, body: { confirmSlug: "wrong" } })).status).toBe(409);
    expect((await api("POST", `${base}/archive`, { cookie: owner, body: { confirmSlug: "tenant-b" } })).status).toBe(200);
    expect((await api("GET", `${base}/records`, { cookie: owner })).status).toBe(404);
    expect((await api("GET", "/api/v1/records", { apiKey: s.keyB.secret })).status).toBe(401);
  });
});
