/**
 * Real HTTP against a running dev server: `npm run dev`, then `npm run smoke`.
 * Pass another address as the first argument. Uses the seeded demo users.
 */
import assert from "node:assert/strict";
import { SaasBaseApiError, SaasBaseClient, signWebhook } from "../src/client";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const run = Date.now().toString(36);

interface Reply {
  status: number;
  headers: Headers;
  body: Record<string, unknown>;
}

async function call(method: string, path: string, options: { cookie?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<Reply> {
  const response = await fetch(base + path, {
    method,
    redirect: "manual",
    headers: {
      Origin: base,
      ...(options.cookie ? { Cookie: options.cookie } : {}),
      ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
      ...options.headers,
    },
    ...(options.body === undefined ? {} : { body: typeof options.body === "string" ? options.body : JSON.stringify(options.body) }),
  });
  const text = await response.text();
  const json = (response.headers.get("content-type") ?? "").includes("json");
  return { status: response.status, headers: response.headers, body: json ? (JSON.parse(text) as Record<string, unknown>) : {} };
}

async function signIn(email: string): Promise<{ cookie: string; organizationId: string }> {
  const reply = await call("POST", "/api/auth/sign-in/email", { body: { email, password: "Demo-Passw0rd!" } });
  assert.equal(reply.status, 200, `sign in as ${email}`);
  const cookie = reply.headers.get("set-cookie")?.split(";")[0] ?? "";
  const { body } = await call("GET", "/api/workspaces", { cookie });
  const [workspace] = body.data as Array<{ id: string }>;
  assert.ok(workspace);
  return { cookie, organizationId: workspace.id };
}

async function step(name: string, work: () => Promise<void>): Promise<void> {
  await work();
  console.log(`ok  ${name}`);
}

async function main(): Promise<void> {
  await step("health and security headers", async () => {
    assert.equal((await call("GET", "/api/health/ready")).status, 200);
    const home = await call("GET", "/");
    assert.equal(home.headers.get("x-frame-options"), "DENY");
    assert.match(home.headers.get("content-security-policy") ?? "", /nonce-/);
  });
  await step("anonymous visitors are sent to sign-in", async () => {
    const reply = await call("GET", "/app");
    assert.equal(reply.status, 307);
    assert.match(reply.headers.get("location") ?? "", /\/sign-in\?next=%2Fapp$/);
  });

  const a = await signIn("owner@org-a.test");
  const b = await signIn("owner@org-b.test");
  await step("Org A cannot see Org B", async () => {
    assert.equal((await call("GET", `/api/workspaces/${b.organizationId}/records`, { cookie: a.cookie })).status, 404);
  });

  const created = await call("POST", `/api/workspaces/${a.organizationId}/api-keys`, {
    cookie: a.cookie,
    body: { name: `Smoke ${run}`, scopes: ["records:read", "records:write", "records:delete"], expiresInDays: 1 },
  });
  assert.equal(created.status, 201);
  const client = new SaasBaseClient({ baseUrl: base, apiKey: String(created.body.secret) });
  await step("SDK: create, replay, conflict, archive", async () => {
    const input = { code: `SMOKE-${run}`, title: "Smoke test", amountKes: 100 };
    const key = `smoke-${run}`;
    const first = await client.records.create(input, { idempotencyKey: key });
    assert.equal((await client.records.create(input, { idempotencyKey: key })).replayed, true);
    await assert.rejects(
      client.records.create({ ...input, title: "Different" }, { idempotencyKey: key }),
      (error: unknown) => error instanceof SaasBaseApiError && error.status === 409,
    );
    assert.equal((await client.records.archive(first.record.id)).status, "ARCHIVED");
  });
  await step("a revoked key stops working", async () => {
    const { id } = created.body.apiKey as { id: string };
    await call("DELETE", `/api/workspaces/${a.organizationId}/api-keys/${id}`, { cookie: a.cookie });
    await assert.rejects(client.me(), (error: unknown) => error instanceof SaasBaseApiError && error.status === 401);
  });
  await step("billing webhook: forged is refused, signed is recorded once", async () => {
    const eventId = `evt_smoke_${run}`;
    const rawBody = JSON.stringify({
      eventId,
      type: "payment.succeeded",
      occurredAt: new Date().toISOString(),
      data: { organizationId: b.organizationId, amountMinor: 100, currency: "KES", planTier: "STARTER" },
    });
    const post = (secret: string) =>
      call("POST", "/api/webhooks/billing/mpesa-daraja-kit", {
        body: rawBody,
        headers: { ...signWebhook({ rawBody, secret, eventId }) },
      });
    assert.equal((await post("wrong-secret")).status, 401);
    // Underpaid on purpose, so the smoke test never changes a plan.
    assert.equal((await post("dev-billing-webhook-secret")).body.status, "REJECTED");
    assert.equal((await post("dev-billing-webhook-secret")).headers.get("idempotency-replayed"), "true");
  });
  console.log("\nAll smoke checks passed.");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
