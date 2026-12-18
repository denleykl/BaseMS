import { describe, expect, it } from "vitest";
import { api } from "./helpers/http";
import { useWorld } from "./helpers/world";

const onPostgres = process.env.TEST_DRIVER === "postgres";

async function sql(text: string): Promise<unknown[]> {
  const { Client } = await import("pg");
  const client = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  await client.connect();
  try {
    return (await client.query(text)).rows as unknown[];
  } finally {
    await client.end();
  }
}

describe.skipIf(!onPostgres)("PostgreSQL-only guarantees", () => {
  const world = useWorld();

  it("refuses to update or delete audit rows, even with raw SQL", async () => {
    await world.current.createTeam("immutable");
    await expect(sql(`UPDATE "AuditLog" SET "action" = 'forged'`)).rejects.toThrow(/append-only/);
    await expect(sql(`DELETE FROM "AuditLog"`)).rejects.toThrow(/append-only/);
  });

  it("enables row level security on every table", async () => {
    const open = await sql(
      `SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND NOT relrowsecurity AND relname <> '_prisma_migrations'`,
    );
    expect(open).toEqual([]);
  });

  it("rejects negative money", async () => {
    const team = await world.current.createTeam("money");
    await world.current.createRecord(team, "M-1");
    await expect(sql(`UPDATE "StarterRecord" SET "amountKes" = -1`)).rejects.toThrow(/nonnegative/);
  });
});

describe.skipIf(!onPostgres)("Better Auth on PostgreSQL", () => {
  const world = useWorld({ AUTH_MODE: "better-auth" });
  const PASSWORD = "a-long-password";
  const auth = (path: string, body: object, cookie?: string) => api("POST", `/api/auth${path}`, { body, cookie });
  const cookieOf = (response: { headers: Headers }) => response.headers.get("set-cookie")?.split(";")[0] ?? "";
  async function mailedToken(email: string) {
    await world.current.drain();
    const mail = world.current.app.mailbox.list().find((message) => message.to === email);
    return new URL(/https?:\/\/\S+/.exec(mail?.text ?? "")?.[0] ?? "http://none").searchParams.get("token") ?? "";
  }
  async function signUp(email: string) {
    expect((await auth("/sign-up/email", { name: "Ada", email, password: PASSWORD, callbackURL: "/onboarding" })).status).toBe(200);
    const verified = await api("GET", `/api/auth/verify-email?token=${encodeURIComponent(await mailedToken(email))}`);
    expect(verified.status, verified.text).toBe(200);
    return cookieOf(verified);
  }

  it("runs the same journey: sign-up, verify, workspace, switch, invite, accept", async () => {
    const email = "owner@ba.test";
    const unverified = await auth("/sign-up/email", { name: "Ada", email, password: PASSWORD });
    expect(unverified.headers.get("set-cookie")).toBeNull();
    expect((await auth("/sign-in/email", { email, password: PASSWORD })).body.error.code).toBe("EMAIL_NOT_VERIFIED");
    await api("GET", `/api/auth/verify-email?token=${encodeURIComponent(await mailedToken(email))}`);
    const signedIn = await auth("/sign-in/email", { email, password: PASSWORD });
    const cookie = cookieOf(signedIn);
    expect(cookie).toMatch(/^wsb\.session_token=/);
    expect(signedIn.text).not.toContain("token");
    expect((await api("GET", "/api/auth/get-session", { cookie })).text).not.toContain('"token"');

    const workspace = await api("POST", "/api/workspaces", { cookie, body: { name: "Better Org" } });
    expect(workspace.status).toBe(201);
    const session = await world.current.app.auth.getSession(new Headers({ cookie }));
    expect(session?.session.activeOrganizationId).toBe(workspace.body.id);

    await api("POST", `/api/workspaces/${workspace.body.id}/invitations`, { cookie, body: { email: "guest@ba.test" } });
    await world.current.drain();
    const mail = world.current.app.mailbox.list().find((message) => message.to === "guest@ba.test");
    const token = /\/invite\/([\w-]+)/.exec(mail?.text ?? "")?.[1] ?? "";
    const guest = await signUp("guest@ba.test");
    expect((await api("POST", "/api/invitations/accept", { cookie: guest, body: { token } })).status).toBe(200);
    expect((await api("GET", `/api/workspaces/${workspace.body.id}/records`, { cookie: guest })).status).toBe(200);
  });

  it("blocks the organization plugin's own endpoints, which would bypass our invariants", async () => {
    const cookie = await signUp("bypass@ba.test");
    for (const path of ["/organization/create", "/organization/invite-member", "/organization/remove-member", "/organization/leave", "/delete-user"])
      expect((await auth(path, { name: "x", slug: "x" }, cookie)).status, path).toBe(404);
  });

  it("resets and changes passwords, and revokes sessions", async () => {
    const email = "reset@ba.test";
    const first = await signUp(email);
    const second = cookieOf(await auth("/sign-in/email", { email, password: PASSWORD }));
    expect((await api("GET", "/api/me/sessions", { cookie: first })).body.data).toHaveLength(2);
    const changed = await auth("/change-password", { currentPassword: PASSWORD, newPassword: "second-password" }, first);
    expect(changed.status, changed.text).toBe(200);
    expect((await api("GET", "/api/me/sessions", { cookie: second })).status).toBe(401);
    expect((await api("GET", "/api/me/sessions", { cookie: first })).status).toBe(200);

    expect((await auth("/request-password-reset", { email })).status).toBe(200);
    const reset = await auth("/reset-password", { token: await mailedToken(email), newPassword: "third-password" });
    expect(reset.status, reset.text).toBe(200);
    expect((await api("GET", "/api/me/sessions", { cookie: first })).status).toBe(401);
    expect((await auth("/sign-in/email", { email, password: "second-password" })).status).toBe(401);
    expect((await auth("/sign-in/email", { email, password: "third-password" })).status).toBe(200);
  });

  it("answers errors in the shared envelope and hides existing accounts", async () => {
    await signUp("known@ba.test");
    const again = await auth("/sign-up/email", { name: "Ada", email: "known@ba.test", password: PASSWORD });
    expect(again.status).toBe(200);
    await world.current.drain();
    expect(world.current.app.mailbox.list()[0]?.subject).toMatch(/already have/);
    const wrong = await auth("/sign-in/email", { email: "known@ba.test", password: "wrong-password" });
    expect(wrong.status).toBe(401);
    expect(Object.keys(wrong.body.error)).toEqual(["code", "message", "details", "requestId"]);
  });

  it("signs in users seeded by local-dev, because both modes share one hash format", async () => {
    const { seedDemoData, DEMO_PASSWORD } = await import("@/server/seed/demo");
    expect(await seedDemoData(world.current.app)).toBe(true);
    expect(await seedDemoData(world.current.app)).toBe(false);
    expect((await auth("/sign-in/email", { email: "owner@org-a.test", password: DEMO_PASSWORD })).status).toBe(200);
  });
});
