import { describe, expect, it } from "vitest";
import { api } from "./helpers/http";
import { useWorld } from "./helpers/world";

const PASSWORD = "a-long-password";

describe("local-dev auth", () => {
  const world = useWorld();
  const auth = (path: string, body: object, cookie?: string, headers?: Record<string, string>) =>
    api("POST", `/api/auth${path}`, { body, cookie, ...(headers ? { headers } : {}) });
  const cookieOf = (response: { headers: Headers }) => response.headers.get("set-cookie")?.split(";")[0] ?? "";
  async function mailedToken(email: string): Promise<string> {
    await world.current.drain();
    const mail = world.current.app.mailbox.list().find((message) => message.to === email);
    return /[?&]token=([\w-]+)/.exec(mail?.text ?? "")?.[1] ?? "";
  }
  async function verifiedUser(email: string) {
    await auth("/sign-up/email", { name: "Ada", email, password: PASSWORD });
    return cookieOf(await api("GET", `/api/auth/verify-email?token=${await mailedToken(email)}`));
  }

  it("requires verification, then signs in with an HttpOnly cookie", async () => {
    const email = "ada@x.test";
    expect((await auth("/sign-up/email", { name: "Ada", email, password: "short" })).status).toBe(400);
    expect((await auth("/sign-up/email", { name: "Ada", email: "ADA@x.test", password: PASSWORD })).status).toBe(200);
    expect((await auth("/sign-in/email", { email, password: PASSWORD })).body.error.code).toBe("EMAIL_NOT_VERIFIED");
    const token = await mailedToken(email);
    const verified = await api("GET", `/api/auth/verify-email?token=${token}`);
    expect(verified.status).toBe(200);
    expect((await api("GET", `/api/auth/verify-email?token=${token}`)).status).toBe(400);
    expect((await auth("/sign-in/email", { email, password: "wrong-password" })).status).toBe(401);
    const signedIn = await auth("/sign-in/email", { email, password: PASSWORD });
    expect(signedIn.headers.get("set-cookie")).toMatch(/^wsb\.session_token=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=604800$/);
    expect((await api("GET", "/api/workspaces", { cookie: cookieOf(signedIn) })).status).toBe(200);
  });

  it("stores neither passwords nor session tokens in the clear", async () => {
    const cookie = await verifiedUser("hash@x.test");
    const { store } = world.current.app;
    const user = await store.users.findByEmail("hash@x.test");
    const account = await store.accounts.findCredential(user?.id ?? "");
    expect(account?.password).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/);
    const [session] = await store.sessions.listActiveForUser(user?.id ?? "", world.current.clock.now);
    expect(cookie).not.toContain(session?.token);
  });

  it("does not reveal which emails have accounts", async () => {
    await verifiedUser("known@x.test");
    const strip = (text: string) => text.replaceAll(/known|ghost/g, "x");
    const known = await auth("/sign-up/email", { name: "Ada", email: "known@x.test", password: PASSWORD });
    const ghost = await auth("/sign-up/email", { name: "Ada", email: "ghost@x.test", password: PASSWORD });
    expect([known.status, strip(known.text)]).toEqual([ghost.status, strip(ghost.text)]);
    const badKnown = await auth("/sign-in/email", { email: "known@x.test", password: "nope-nope-nope" });
    const badGhost = await auth("/sign-in/email", { email: "nobody@x.test", password: "nope-nope-nope" });
    expect([badKnown.status, badKnown.body.error.message]).toEqual([badGhost.status, badGhost.body.error.message]);
    const resetKnown = await auth("/request-password-reset", { email: "known@x.test" });
    const resetGhost = await auth("/request-password-reset", { email: "nobody@x.test" });
    expect(resetKnown.text).toBe(resetGhost.text);
  });

  it("resets a password once, within the hour, and signs out every session", async () => {
    const email = "reset@x.test";
    const cookie = await verifiedUser(email);
    await auth("/request-password-reset", { email });
    const stale = await mailedToken(email);
    world.current.clock.advance(61 * 60_000);
    expect((await auth("/reset-password", { token: stale, newPassword: "brand-new-password" })).status).toBe(400);
    await auth("/request-password-reset", { email });
    const token = await mailedToken(email);
    expect((await auth("/reset-password", { token, newPassword: "brand-new-password" })).status).toBe(200);
    expect((await auth("/reset-password", { token, newPassword: "another-password" })).status).toBe(400);
    expect((await api("GET", "/api/workspaces", { cookie })).status).toBe(401);
    expect((await auth("/sign-in/email", { email, password: PASSWORD })).status).toBe(401);
    expect((await auth("/sign-in/email", { email, password: "brand-new-password" })).status).toBe(200);
  });

  it("lists and revokes sessions, and a password change signs out other devices", async () => {
    const email = "devices@x.test";
    const first = await verifiedUser(email);
    const second = cookieOf(await auth("/sign-in/email", { email, password: PASSWORD }));
    const third = cookieOf(await auth("/sign-in/email", { email, password: PASSWORD }));
    const list = await api("GET", "/api/me/sessions", { cookie: first });
    expect(list.body.data).toHaveLength(3);
    expect(list.text).not.toContain("token");
    const thirdId = (await world.current.app.auth.getSession(new Headers({ cookie: third })))?.session.id;
    expect((await api("DELETE", `/api/me/sessions/${thirdId}`, { cookie: first })).status).toBe(204);
    expect((await api("GET", "/api/me/sessions", { cookie: third })).status).toBe(401);

    const other = await verifiedUser("stranger@x.test");
    const secondId = (await world.current.app.auth.getSession(new Headers({ cookie: second })))?.session.id;
    expect((await api("DELETE", `/api/me/sessions/${secondId}`, { cookie: other })).status).toBe(404);

    expect((await auth("/change-password", { currentPassword: "wrong-password", newPassword: "next-password-1" }, first)).status).toBe(400);
    expect((await auth("/change-password", { currentPassword: PASSWORD, newPassword: "next-password-1" }, first)).status).toBe(200);
    expect((await api("GET", "/api/me/sessions", { cookie: first })).status).toBe(200);
    expect((await api("GET", "/api/me/sessions", { cookie: second })).status).toBe(401);
    expect((await auth("/sign-out", {}, first)).headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await api("GET", "/api/me/sessions", { cookie: first })).status).toBe(401);
  });

  it("expires sessions and extends active ones", async () => {
    const cookie = await verifiedUser("rolling@x.test");
    world.current.clock.advance(5 * 86_400_000);
    expect((await api("GET", "/api/me/sessions", { cookie })).status).toBe(200);
    world.current.clock.advance(5 * 86_400_000);
    expect((await api("GET", "/api/me/sessions", { cookie })).status).toBe(200);
    world.current.clock.advance(8 * 86_400_000);
    expect((await api("GET", "/api/me/sessions", { cookie })).status).toBe(401);
  });

  it("serves only the allow-listed paths, with CSRF and rate limits", async () => {
    for (const path of ["/organization/create", "/organization/remove-member", "/delete-user", "/update-user"])
      expect((await auth(path, {})).status, path).toBe(404);
    const foreign = await api("POST", "/api/auth/sign-in/email", { body: { email: "a@x.test", password: "x" }, origin: "https://evil.test" });
    expect(foreign.body.error.code).toBe("CSRF_REJECTED");
    const statuses = [];
    for (let i = 0; i < 25; i += 1)
      statuses.push((await auth("/sign-in/email", { email: "brute@x.test", password: "guess-guess" }, undefined, { "x-forwarded-for": `10.0.0.${i}` })).status);
    expect(statuses.filter((status) => status === 429)).toHaveLength(5);
  });
});

describe("without email verification", () => {
  const world = useWorld({ REQUIRE_EMAIL_VERIFICATION: "false" });
  it("signs the new user straight in and onboards them", async () => {
    const response = await api("POST", "/api/auth/sign-up/email", { body: { name: "Q", email: "quick@x.test", password: PASSWORD } });
    const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
    const created = await api("POST", "/api/workspaces", { cookie, body: { name: "Café Ñandú & Sons" } });
    expect(created.body.slug).toBe("cafe-nandu-sons");
    const { store } = world.current.app;
    expect(await store.settings.findByOrganization(created.body.id)).toMatchObject({ timezone: "Africa/Nairobi", currency: "KES" });
    expect(await store.subscriptions.findByOrganization(created.body.id)).toMatchObject({ planTier: "FREE", status: "ACTIVE" });
    expect((await store.auditLogs.list(created.body.id, {}, { page: 1, pageSize: 5 })).items.map((row) => row.action)).toEqual(["org.created"]);
    expect((await api("POST", "/api/workspaces", { cookie, body: { name: "Café Ñandú & Sons" } })).body.slug).toMatch(/^cafe-nandu-sons-/);
    expect((await api("POST", "/api/workspaces", { cookie, body: { name: "Other", slug: "cafe-nandu-sons" } })).status).toBe(409);
  });
});
