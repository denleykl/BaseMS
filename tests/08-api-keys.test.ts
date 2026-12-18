import { describe, expect, it } from "vitest";
import { sha256Hex } from "@/lib/crypto";
import { api } from "./helpers/http";
import { useWorld } from "./helpers/world";

describe("API keys", () => {
  const world = useWorld();

  it("shows the secret once and stores only its hash", async () => {
    const team = await world.current.createTeam("vault");
    const { cookie } = team.people.OWNER;
    const path = `/api/workspaces/${team.organizationId}/api-keys`;
    const created = await api("POST", path, { cookie, body: { name: "Android app", scopes: ["records:read"] } });
    const secret = created.body.secret;
    expect(secret).toMatch(/^sk_test_[A-Za-z0-9_-]{43}$/);
    expect(created.headers.get("cache-control")).toBe("no-store");

    const [row] = await world.current.app.store.apiKeys.list(team.organizationId);
    expect(row?.keyHash).toBe(sha256Hex(secret));
    expect(JSON.stringify(row)).not.toContain(secret);
    expect(secret.startsWith(row?.keyPrefix ?? "?")).toBe(true);
    const listed = await api("GET", path, { cookie });
    expect(listed.text).not.toContain(secret);
    expect(listed.text).not.toContain(row?.keyHash);
    const audit = await world.current.app.store.auditLogs.list(team.organizationId, {}, { page: 1, pageSize: 50 });
    expect(JSON.stringify(audit)).not.toContain(secret);
  });

  it("accepts Bearer and X-API-Key, records use, and reports scopes without secrets", async () => {
    const team = await world.current.createTeam("usage");
    const { id, secret } = await world.current.createApiKey(team, ["records:read", "members:read"]);
    const me = await api("GET", "/api/v1/me", { apiKey: secret });
    expect(me.body.apiKey).toEqual({ id, name: "Test key", scopes: ["records:read", "members:read"] });
    expect(me.text).not.toMatch(/keyHash|keyPrefix|sk_test/);
    expect((await api("GET", "/api/v1/me", { headers: { "x-api-key": secret } })).status).toBe(200);
    const { store } = world.current.app;
    const key = await store.apiKeys.findById(team.organizationId, id);
    expect(key?.lastUsedAt?.getTime()).toBe(world.current.clock.now.getTime());
  });

  it("enforces scopes", async () => {
    const team = await world.current.createTeam("scopes");
    const { secret: apiKey } = await world.current.createApiKey(team, ["records:read"]);
    const id = await world.current.createRecord(team, "S-1");
    expect((await api("GET", "/api/v1/records", { apiKey })).status).toBe(200);
    for (const call of [
      api("POST", "/api/v1/records", { apiKey, body: { code: "X", title: "X" } }),
      api("PATCH", `/api/v1/records/${id}`, { apiKey, body: { title: "X" } }),
      api("DELETE", `/api/v1/records/${id}`, { apiKey }),
      api("GET", "/api/v1/audit-logs", { apiKey }),
    ]) {
      const response = await call;
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe("INSUFFICIENT_SCOPE");
    }
    const { secret: writer } = await world.current.createApiKey(team, ["records:write"]);
    expect((await api("PATCH", `/api/v1/records/${id}`, { apiKey: writer, body: { title: "X" } })).status).toBe(200);
    expect((await api("PATCH", `/api/v1/records/${id}`, { apiKey: writer, body: { status: "ARCHIVED" } })).status).toBe(403);
  });

  it("answers 401 identically for missing, unknown, revoked, and expired keys", async () => {
    const team = await world.current.createTeam("dead");
    const revoked = await world.current.createApiKey(team, ["records:read"]);
    const expired = await world.current.createApiKey(team, ["records:read"], 1);
    await api("DELETE", `/api/workspaces/${team.organizationId}/api-keys/${revoked.id}`, { cookie: team.people.OWNER.cookie });
    world.current.clock.advance(25 * 3_600_000);
    const codes = [];
    for (const apiKey of [revoked.secret, expired.secret, `sk_test_${"a".repeat(43)}`, "garbage"]) {
      const response = await api("GET", "/api/v1/me", { apiKey });
      expect(response.status).toBe(401);
      codes.push(`${response.body.error.code}|${response.body.error.message}`);
    }
    codes.push(await api("GET", "/api/v1/me").then((r) => `${r.body.error.code}|${r.body.error.message}`));
    expect(new Set(codes).size).toBe(1);
  });

  it("rate limits guessing", async () => {
    const statuses = [];
    for (let i = 0; i < 35; i += 1) statuses.push((await api("GET", "/api/v1/me", { apiKey: "nope" })).status);
    expect(statuses.slice(0, 30).every((status) => status === 401)).toBe(true);
    const limited = await api("GET", "/api/v1/me", { apiKey: "nope" });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

describe("Idempotency-Key", () => {
  const world = useWorld();
  const post = (apiKey: string, key: string, body: object) =>
    api("POST", "/api/v1/records", { apiKey, body, headers: { "idempotency-key": key } });

  it("replays the same payload, rejects a different one, and scopes keys to the workspace", async () => {
    const a = await world.current.createTeam("idem-a");
    const b = await world.current.createTeam("idem-b");
    const { secret: keyA } = await world.current.createApiKey(a, ["records:write"]);
    const { secret: keyB } = await world.current.createApiKey(b, ["records:write"]);
    const first = await post(keyA, "order-0001", { code: "I-1", title: "Once", amountKes: 10 });
    expect(first.status).toBe(201);
    expect(first.headers.get("idempotency-replayed")).toBeNull();
    const again = await post(keyA, "order-0001", { amountKes: 10, title: "Once", code: "I-1" });
    expect(again.status).toBe(201);
    expect(again.headers.get("idempotency-replayed")).toBe("true");
    expect(again.body).toEqual(first.body);
    const conflict = await post(keyA, "order-0001", { code: "I-1", title: "Changed", amountKes: 10 });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe("IDEMPOTENCY_CONFLICT");
    expect((await post(keyB, "order-0001", { code: "I-1", title: "Other org" })).status).toBe(201);
    expect((await post(keyA, "short", { code: "I-2", title: "x" })).status).toBe(400);
  });

  it("creates one record when identical requests arrive together", async () => {
    const team = await world.current.createTeam("idem-race");
    const { secret } = await world.current.createApiKey(team, ["records:write"]);
    const results = await Promise.all(Array.from({ length: 5 }, () => post(secret, "burst-0001", { code: "R-1", title: "Race" })));
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    expect(results.filter((r) => r.headers.get("idempotency-replayed") === "true")).toHaveLength(4);
    expect(new Set(results.map((r) => String(r.body.id))).size).toBe(1);
  });

  it("does not remember failures, and forgets after the TTL", async () => {
    const team = await world.current.createTeam("idem-ttl");
    const { secret } = await world.current.createApiKey(team, ["records:write"]);
    await world.current.createRecord(team, "DUP");
    expect((await post(secret, "retry-0001", { code: "DUP", title: "x" })).status).toBe(409);
    expect((await post(secret, "retry-0001", { code: "NEW", title: "x" })).status).toBe(201);
    world.current.clock.advance(25 * 3_600_000);
    const later = await post(secret, "retry-0001", { code: "NEWER", title: "x" });
    expect(later.status).toBe(201);
    expect(later.headers.get("idempotency-replayed")).toBeNull();
  });
});
