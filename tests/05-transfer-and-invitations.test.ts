import { describe, expect, it } from "vitest";
import { api } from "./helpers/http";
import { useWorld, type Team } from "./helpers/world";

const HOUR = 3_600_000;

describe("ownership transfer", () => {
  const world = useWorld();

  it("promotes the target, demotes the caller, and audits it atomically", async () => {
    const team = await world.current.createTeam("handover");
    const { store } = world.current.app;
    const path = `/api/workspaces/${team.organizationId}/transfer-ownership`;
    const { cookie, memberId } = team.people.OWNER;
    expect((await api("POST", path, { cookie, body: { memberId } })).status).toBe(409);
    const response = await api("POST", path, { cookie, body: { memberId: team.people.MEMBER.memberId } });
    expect(response.body).toMatchObject({ demotedSelf: true });
    expect((await store.members.findById(team.organizationId, team.people.MEMBER.memberId))?.role).toBe("OWNER");
    expect((await store.members.findById(team.organizationId, memberId))?.role).toBe("ADMIN");
    const audit = await store.auditLogs.list(team.organizationId, { action: "ownership.transferred" }, { page: 1, pageSize: 5 });
    expect(audit.items[0]).toMatchObject({
      actorUserId: team.people.OWNER.userId,
      beforeJson: { targetRole: "MEMBER", actorRole: "OWNER" },
      afterJson: { targetRole: "OWNER", actorRole: "ADMIN" },
    });
    expect((await api("POST", path, { cookie, body: { memberId: team.people.ADMIN.memberId } })).status).toBe(403);
  });

  it("can keep the caller as a second owner", async () => {
    const team = await world.current.createTeam("shared");
    await api("POST", `/api/workspaces/${team.organizationId}/transfer-ownership`, {
      cookie: team.people.OWNER.cookie,
      body: { memberId: team.people.ADMIN.memberId, demoteSelf: false },
    });
    expect(await world.current.app.store.members.count(team.organizationId, "OWNER")).toBe(2);
  });
});

describe("invitation lifecycle", () => {
  const world = useWorld();

  async function invite(team: Team, email: string, role = "MEMBER") {
    const response = await api("POST", `/api/workspaces/${team.organizationId}/invitations`, {
      cookie: team.people.OWNER.cookie,
      body: { email, role },
    });
    await world.current.drain();
    return response;
  }
  /** Reads the link from the dev mailbox, as a person would. */
  function latestToken(email: string): string {
    const message = world.current.app.mailbox.list().find((item) => item.to === email);
    const token = /\/invite\/([A-Za-z0-9_-]+)/.exec(message?.text ?? "")?.[1];
    if (!token) throw new Error(`No invite for ${email}`);
    return token;
  }
  const accept = (cookie: string, token: string) => api("POST", "/api/invitations/accept", { cookie, body: { token } });

  it("stores only a hash, never returns the token, and lets a matching user join once", async () => {
    const team = await world.current.createTeam("inviter");
    const created = await invite(team, "New@Person.test", "VIEWER");
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ email: "new@person.test", role: "VIEWER", status: "PENDING" });
    const token = latestToken("new@person.test");
    expect(created.text).not.toContain(token);
    const row = (await world.current.app.store.invitations.list(team.organizationId))[0];
    expect(row?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row?.expiresAt.getTime()).toBe(world.current.clock.now.getTime() + 72 * HOUR);
    const outbox = await world.current.app.store.outbox.list(team.organizationId, { limit: 10 });
    expect(JSON.stringify(outbox)).not.toContain(token);

    const person = await world.current.createPerson("new@person.test");
    const joined = await accept(person.cookie, token);
    expect(joined.body).toEqual({ organizationId: team.organizationId, role: "VIEWER" });
    const session = await world.current.app.auth.getSession(new Headers({ cookie: person.cookie }));
    expect(session?.session.activeOrganizationId).toBe(team.organizationId);
    expect((await accept(person.cookie, token)).body.error.code).toBe("INVITATION_USED");
  });

  it("blocks duplicates, including simultaneous ones, and existing members", async () => {
    const team = await world.current.createTeam("dupes");
    const results = await Promise.all([invite(team, "twin@x.test"), invite(team, "twin@x.test")]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await invite(team, "TWIN@x.test")).body.error.code).toBe("INVITATION_EXISTS");
    expect((await invite(team, team.people.VIEWER.email)).body.error.code).toBe("ALREADY_MEMBER");
    expect((await invite(team, "boss@x.test", "OWNER")).status).toBe(400);
  });

  it("rejects expired, revoked, and unknown tokens", async () => {
    const team = await world.current.createTeam("stale");
    const base = `/api/workspaces/${team.organizationId}/invitations`;
    const { cookie } = team.people.OWNER;
    const late = await world.current.createPerson("late@x.test");
    await invite(team, "late@x.test");
    const expired = latestToken("late@x.test");
    world.current.clock.advance(73 * HOUR);
    expect((await accept(late.cookie, expired)).body.error.code).toBe("INVITATION_EXPIRED");
    // An expired invite does not block a fresh one.
    expect((await invite(team, "late@x.test")).status).toBe(201);

    const gone = await world.current.createPerson("gone@x.test");
    const { body } = await invite(team, "gone@x.test");
    const revoked = latestToken("gone@x.test");
    expect((await api("DELETE", `${base}/${body.id}`, { cookie })).status).toBe(204);
    expect((await accept(gone.cookie, revoked)).body.error.code).toBe("INVITATION_REVOKED");
    expect((await api("POST", `${base}/${body.id}/resend`, { cookie })).status).toBe(409);
    expect((await accept(gone.cookie, "x".repeat(43))).status).toBe(404);
  });

  it("rotates the token on resend and refuses the wrong account", async () => {
    const team = await world.current.createTeam("rotate");
    const { body } = await invite(team, "target@x.test");
    const first = latestToken("target@x.test");
    const resent = await api("POST", `/api/workspaces/${team.organizationId}/invitations/${body.id}/resend`, {
      cookie: team.people.ADMIN.cookie,
    });
    expect(resent.status).toBe(200);
    await world.current.drain();
    const second = latestToken("target@x.test");
    expect(second).not.toBe(first);

    const target = await world.current.createPerson("target@x.test");
    const other = await world.current.createPerson("other@x.test");
    expect((await accept(target.cookie, first)).status).toBe(404);
    const mismatch = await accept(other.cookie, second);
    expect(mismatch.status).toBe(403);
    expect(mismatch.body.error.code).toBe("INVITATION_EMAIL_MISMATCH");
    expect((await accept(target.cookie, second)).status).toBe(200);
  });

  it("takes a new person from invite to membership through sign-up", async () => {
    const team = await world.current.createTeam("signup");
    await invite(team, "fresh@x.test");
    const token = latestToken("fresh@x.test");
    const signUp = await api("POST", "/api/auth/sign-up/email", {
      body: { name: "Fresh Face", email: "fresh@x.test", password: "a-long-password", callbackURL: `/invite/${token}` },
    });
    expect(signUp.status).toBe(200);
    expect(signUp.headers.get("set-cookie")).toBeNull();
    await world.current.drain();
    const mail = world.current.app.mailbox.list()[0];
    const link = new URL(/https?:\/\/\S+/.exec(mail?.text ?? "")?.[0] ?? "");
    expect(link.searchParams.get("next")).toBe(`/invite/${token}`);
    const verified = await api("GET", `/api/auth/verify-email?token=${link.searchParams.get("token")}`);
    const cookie = verified.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect((await accept(cookie, token)).status).toBe(200);
  });
});
