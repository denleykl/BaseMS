import { describe, expect, it } from "vitest";
import type { Store } from "@/db/store.interface";
import { api } from "./helpers/http";
import { useWorld, type Team } from "./helpers/world";

describe("last-owner protection", () => {
  const world = useWorld();
  const owners = (team: Team) => world.current.app.store.members.count(team.organizationId, "OWNER");
  const member = (team: Team, role: keyof Team["people"]) =>
    `/api/workspaces/${team.organizationId}/members/${team.people[role].memberId}`;

  it("blocks demoting, removing, or leaving as the only owner", async () => {
    const team = await world.current.createTeam("solo");
    const { cookie } = team.people.OWNER;
    for (const call of [
      api("PATCH", member(team, "OWNER"), { cookie, body: { role: "ADMIN" } }),
      api("DELETE", member(team, "OWNER"), { cookie }),
    ]) {
      const response = await call;
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("LAST_OWNER");
    }
    expect(await owners(team)).toBe(1);
  });

  async function twoOwners(slug: string) {
    const team = await world.current.createTeam(slug);
    const { cookie } = team.people.OWNER;
    await api("PATCH", member(team, "ADMIN"), { cookie, body: { role: "OWNER" } });
    expect(await owners(team)).toBe(2);
    return team;
  }

  it("lets exactly one of two parallel demotions through", async () => {
    const team = await twoOwners("race-demote");
    const { cookie } = team.people.OWNER;
    const results = await Promise.all([
      api("PATCH", member(team, "ADMIN"), { cookie, body: { role: "MEMBER" } }),
      api("PATCH", member(team, "OWNER"), { cookie, body: { role: "MEMBER" } }),
    ]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await owners(team)).toBe(1);
  });

  it("holds when the two owners attack each other, or both leave, many times over", async () => {
    for (let round = 0; round < 10; round += 1) {
      const team = await twoOwners(`race-${round}`);
      const first = team.people.OWNER.cookie;
      const second = team.people.ADMIN.cookie;
      const calls =
        round % 2 === 0
          ? [api("DELETE", member(team, "ADMIN"), { cookie: first }), api("DELETE", member(team, "OWNER"), { cookie: second })]
          : [api("DELETE", member(team, "OWNER"), { cookie: first }), api("DELETE", member(team, "ADMIN"), { cookie: second })];
      const statuses = (await Promise.all(calls)).map((r) => r.status);
      expect(statuses.filter((status) => status === 200), `round ${round}: ${statuses}`).toHaveLength(1);
      expect(await owners(team)).toBe(1);
    }
  });

  /**
   * Proves the tests above can fail. The same check without the workspace lock loses the
   * race on MemoryStore, as it would on PostgreSQL at READ COMMITTED.
   */
  it("would catch a service that forgot the lock", async () => {
    const team = await twoOwners("canary");
    const naiveDemote = (store: Store, memberId: string) =>
      store.transaction(async (tx) => {
        if ((await tx.members.count(team.organizationId, "OWNER")) <= 1) throw new Error("last owner");
        // Both transactions have read "two owners" before either one writes.
        await new Promise((resolve) => setTimeout(resolve, 50));
        await tx.members.updateRole(team.organizationId, memberId, "MEMBER");
      });
    const { store } = world.current.app;
    await Promise.all([
      naiveDemote(store, team.people.OWNER.memberId),
      naiveDemote(store, team.people.ADMIN.memberId),
    ]);
    expect(await owners(team)).toBe(0);
  });

  it("acts on the caller's current role, not the one read before the lock", async () => {
    const team = await twoOwners("stale-role");
    const { app, contextFor } = world.current;
    const stale = await contextFor(team, "ADMIN");
    await api("PATCH", member(team, "ADMIN"), { cookie: team.people.OWNER.cookie, body: { role: "VIEWER" } });
    await expect(app.services.members.remove(stale, team.people.MEMBER.memberId)).rejects.toMatchObject({ status: 403 });
  });
});
