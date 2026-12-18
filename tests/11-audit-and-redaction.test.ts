import { Writable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { createLogger } from "@/lib/logger";
import { redact } from "@/lib/redact";
import { createVerifiedContext } from "@/server/tenancy/context";
import { appendAudit } from "@/server/services/audit.service";
import { api } from "./helpers/http";
import { useWorld } from "./helpers/world";

describe("redaction", () => {
  it("removes secrets by key and by pattern, and keeps useful fields", () => {
    const clean = JSON.stringify(
      redact({
        email: "a@b.test",
        password: "hunter2hunter2",
        nested: { newPassword: "p4ss", apiKey: "k", Authorization: "Bearer abc.def", refreshToken: "r", tokenHash: "h" },
        headers: new Headers({ cookie: "wsb.session_token=xyz", "x-api-key": "sk_live_aaa" }),
        url: "https://x.test/invite/AbCdEf123?token=zzz&next=/app",
        note: "key sk_live_abcdef and whsec_qwerty",
        signingSecretEncrypted: "v1.a.b.c",
        database: "postgresql://app:dbpass@host/db",
        maxApiKeys: 3,
      }),
    );
    for (const secret of ["hunter2", "p4ss", "abc.def", "xyz", "sk_live_aaa", "AbCdEf123", "zzz", "abcdef", "qwerty", "v1.a.b.c", "dbpass"])
      expect(clean).not.toContain(secret);
    expect(clean).toContain("a@b.test");
    expect(clean).toContain('"maxApiKeys":3');
    expect(clean).toContain("next=/app");
  });

  it("applies to every log line, including messages and errors", () => {
    let output = "";
    const logger = createLogger({ level: "trace" }, new Writable({ write: (chunk: Buffer, _e, done) => { output += chunk.toString(); done(); } }));
    logger.info({ password: "pw-in-object", req: { headers: { authorization: "Bearer tok-1" } } }, "visit /reset-password/path-tok?token=query-tok");
    logger.error({ err: new Error("failed with sk_test_errorsecret") }, "boom");
    logger.child({ cookie: "child-cookie" }).warn("child");
    for (const secret of ["pw-in-object", "tok-1", "path-tok", "query-tok", "errorsecret", "child-cookie"]) expect(output).not.toContain(secret);
    expect(output).toContain("boom");
  });
});

describe("audit log", () => {
  const world = useWorld();

  it("has no way to change or remove an entry", () => {
    expect(Object.keys(world.current.app.store.auditLogs).sort()).toEqual(["append", "list", "listActions"]);
  });

  it("redacts before and after snapshots", async () => {
    const team = await world.current.createTeam("redacted");
    const { store } = world.current.app;
    const organization = await store.organizations.findById(team.organizationId);
    if (!organization) throw new Error("missing");
    const ctx = createVerifiedContext(organization, { type: "system", name: "test" }, { requestId: "req_abcdefgh", ipAddress: "10.0.0.1" });
    await appendAudit(store, ctx, {
      action: "test.redaction",
      targetType: "Test",
      targetId: null,
      before: { password: "before-pw", secret: "before-secret" },
      after: { apiKey: "sk_live_afterkey", link: "https://x/invite/after-token", visible: "ok" },
    });
    const { items } = await store.auditLogs.list(team.organizationId, { action: "test.redaction" }, { page: 1, pageSize: 1 });
    const text = JSON.stringify(items[0]);
    for (const secret of ["before-pw", "before-secret", "afterkey", "after-token"]) expect(text).not.toContain(secret);
    expect(text).toContain('"visible":"ok"');
  });

  it("leaves no secret behind after a full session of sensitive actions", async () => {
    const team = await world.current.createTeam("sweep");
    const { cookie } = team.people.OWNER;
    const base = `/api/workspaces/${team.organizationId}`;
    const key = await api("POST", `${base}/api-keys`, { cookie, body: { name: "Sweep", scopes: ["records:read"] } });
    const hook = await api("POST", `${base}/webhooks`, { cookie, body: { url: "https://example.com", subscribedEvents: ["record.created"] } });
    await api("POST", `${base}/invitations`, { cookie, body: { email: "new@x.test" } });
    await api("POST", "/api/auth/sign-up/email", { body: { name: "N", email: "n@x.test", password: "correct horse battery" } });
    await api("POST", "/api/auth/sign-in/email", { body: { email: "n@x.test", password: "wrong horse battery" } });
    await api("GET", "/api/v1/me", { apiKey: String(key.body.secret) });
    await world.current.drain();
    const tokens = world.current.app.mailbox.list().flatMap((mail) => [...mail.text.matchAll(/(?:token=|\/invite\/)([\w-]{20,})/g)].map((m) => m[1] ?? ""));
    expect(tokens.length).toBeGreaterThanOrEqual(2);
    const audit = JSON.stringify(await world.current.app.store.auditLogs.list(team.organizationId, {}, { page: 1, pageSize: 100 }));
    for (const secret of [String(key.body.secret), String(hook.body.signingSecret), "correct horse", "wrong horse", team.people.OWNER.sessionToken, ...tokens]) {
      expect(audit).not.toContain(secret);
      expect(world.current.logs()).not.toContain(secret);
    }
    expect(audit).toContain("apikey.created");
  });

  it("carries the request id, attributes API keys, filters, and exports safely", async () => {
    const team = await world.current.createTeam("trace");
    const { cookie } = team.people.OWNER;
    const { secret } = await world.current.createApiKey(team, ["records:write", "audit:read"]);
    const created = await api("POST", "/api/v1/records", { apiKey: secret, body: { code: "T-1", title: "=danger()" }, headers: { "x-request-id": "trace-me-12345" } });
    expect(created.headers.get("x-request-id")).toBe("trace-me-12345");
    const base = `/api/workspaces/${team.organizationId}/audit-logs`;
    const list = await api("GET", `${base}?action=record.created`, { cookie });
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ requestId: "trace-me-12345", actor: { label: "API key: Test key", userId: null } });
    const csv = await api("GET", `${base}/export`, { cookie });
    expect(csv.status).toBe(200);
    expect(csv.text).toContain("record.created");
    expect((await api("GET", `${base}?from=notadate`, { cookie })).status).toBe(400);
  });

  it("serves only what the plan retains", async () => {
    const team = await world.current.createTeam("retention", "FREE");
    const path = `/api/workspaces/${team.organizationId}/audit-logs`;
    const total = async () => (await api("GET", path, { cookie: team.people.OWNER.cookie })).body.pagination.total;
    const { store } = world.current.app;
    await store.auditLogs.append({
      organizationId: team.organizationId, actorUserId: null, actorApiKeyId: null, action: "old.event", targetType: "T", targetId: null,
      beforeJson: null, afterJson: null, requestId: null, ipAddress: null, createdAt: new Date(world.current.clock.now.getTime() - 8 * 86_400_000),
    });
    expect(await total()).toBe(1);
    await store.subscriptions.update(team.organizationId, { planTier: "PRO" });
    expect(await total()).toBe(2);
  });

  it("uses one error envelope everywhere", async () => {
    const response = await api("GET", "/api/workspaces", { headers: { "x-request-id": "bad id with spaces" } });
    expect(response.status).toBe(401);
    expect(Object.keys(response.body.error).sort()).toEqual(["code", "details", "message", "requestId"]);
    expect(response.body.error.requestId).toMatch(/^req_/);
    expect(response.headers.get("x-request-id")).toBe(response.body.error.requestId);
  });

  /** Found in the browser: the app was composed by a page, so a route saw a foreign AppError and said 500. */
  it("recognises errors thrown by a second copy of the module, as Next.js bundling produces", async () => {
    vi.resetModules();
    const foreign = await import("@/lib/errors");
    const store = await import("@/db/store.interface");
    const { errorResponse } = await import("@/server/http/responses");
    vi.resetModules();
    const local = await import("@/lib/errors");
    const localStore = await import("@/db/store.interface");
    expect(local.AppError).not.toBe(foreign.AppError);
    expect(local.isAppError(new foreign.NotFoundError())).toBe(true);
    expect(localStore.isUniqueConstraintError(new store.UniqueConstraintError("t", ["f"]))).toBe(true);
    expect(localStore.isTransactionConflictError(new store.UniqueConstraintError("t", ["f"]))).toBe(false);
    expect(errorResponse(new local.NotFoundError(), "req_12345678", world.current.app.logger).status).toBe(404);
  });
});
