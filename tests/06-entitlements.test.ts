import { describe, expect, it } from "vitest";
import { PLANS } from "@/domain/plans";
import { effectiveTier } from "@/server/entitlements/entitlements";
import { api } from "./helpers/http";
import { useWorld } from "./helpers/world";

const DAY = 86_400_000;

describe("plan quotas and feature flags", () => {
  const world = useWorld();

  it("maxMembers counts members and live invitations", async () => {
    const { createTeam, app } = world.current;
    const team = await createTeam("seats", "FREE");
    const { cookie } = team.people.OWNER;
    const base = `/api/workspaces/${team.organizationId}`;
    const blocked = await api("POST", `${base}/invitations`, { cookie, body: { email: "fifth@x.test" } });
    expect(blocked.status).toBe(402);
    expect(blocked.body.error).toMatchObject({
      code: "QUOTA_EXCEEDED",
      details: { quota: "maxMembers", limit: 3, used: 4, planTier: "FREE" },
    });
    await app.store.members.delete(team.organizationId, team.people.VIEWER.memberId);
    await app.store.members.delete(team.organizationId, team.people.MEMBER.memberId);
    expect((await api("POST", `${base}/invitations`, { cookie, body: { email: "one@x.test" } })).status).toBe(201);
    expect((await api("POST", `${base}/invitations`, { cookie, body: { email: "two@x.test" } })).status).toBe(402);
  });

  it("maxActiveRecords holds under concurrent creates, and archiving frees a slot", async () => {
    const team = await world.current.createTeam("records", "FREE");
    const { store } = world.current.app;
    const { cookie } = team.people.OWNER;
    const limit = PLANS.FREE.quotas.maxActiveRecords ?? 0;
    await store.records.createMany(
      Array.from({ length: limit - 1 }, (_, i) => ({
        organizationId: team.organizationId, code: `F-${i}`, title: "Filler", status: "DRAFT" as const, summary: null,
        amountKes: null, tags: [], metadata: {}, createdById: null, updatedById: null, archivedAt: null,
      })),
    );
    const base = `/api/workspaces/${team.organizationId}/records`;
    const results = await Promise.all(
      ["P1", "P2", "P3"].map((code) => api("POST", base, { cookie, body: { code, title: code } })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 402, 402]);
    expect(await store.records.countLive(team.organizationId)).toBe(limit);
    const [victim] = (await store.records.list(team.organizationId, {}, { page: 1, pageSize: 1 })).items;
    await api("DELETE", `${base}/${victim?.id}`, { cookie });
    expect((await api("POST", base, { cookie, body: { code: "P4", title: "fits" } })).status).toBe(201);
    expect((await api("POST", `${base}/${victim?.id}/restore`, { cookie })).status).toBe(402);
  });

  it("maxApiKeys and apiAccess", async () => {
    const team = await world.current.createTeam("keys", "STARTER");
    const { cookie } = team.people.OWNER;
    const path = `/api/workspaces/${team.organizationId}/api-keys`;
    const create = () => api("POST", path, { cookie, body: { name: "Key", scopes: ["records:read"] } });
    const first = await create();
    await create();
    await create();
    expect((await create()).body.error).toMatchObject({ code: "QUOTA_EXCEEDED", details: { quota: "maxApiKeys" } });
    await api("DELETE", `${path}/${first.body.apiKey.id}`, { cookie });
    const replacement = await create();
    expect(replacement.status).toBe(201);

    await world.current.app.store.subscriptions.update(team.organizationId, { planTier: "FREE" });
    const apiKey = replacement.body.secret;
    const denied = await api("GET", "/api/v1/records", { apiKey });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe("FEATURE_DISABLED");
    expect((await create()).body.error).toMatchObject({ code: "FEATURE_DISABLED", details: { feature: "apiAccess" } });
  });

  it("features outside the plan return FEATURE_DISABLED", async () => {
    const team = await world.current.createTeam("basic", "FREE");
    const { cookie } = team.people.OWNER;
    const base = `/api/workspaces/${team.organizationId}`;
    for (const call of [
      api("GET", `${base}/records/export`, { cookie }),
      api("POST", `${base}/records/import`, { cookie, body: { csv: "code,title\nA,B" } }),
      api("POST", `${base}/webhooks`, { cookie, body: { url: "https://example.com", subscribedEvents: ["record.created"] } }),
      api("PATCH", `${base}/settings`, { cookie, body: { brandColor: "#123456" } }),
    ]) {
      const response = await call;
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe("FEATURE_DISABLED");
    }
  });

  it("lets a workspace opt out but never grant itself a paid feature", async () => {
    const { createTeam, app } = world.current;
    const team = await createTeam("flags", "FREE");
    const { cookie } = team.people.OWNER;
    const settings = `/api/workspaces/${team.organizationId}/settings`;
    const escalate = await api("PATCH", settings, { cookie, body: { featureFlags: { csvImportExport: true } } });
    expect(escalate.status).toBe(403);
    expect((await api("PATCH", settings, { cookie, body: { featureFlags: { grants: { csvImportExport: true } } } })).status).toBe(400);

    const exportPath = `/api/workspaces/${team.organizationId}/records/export`;
    await app.store.settings.update(team.organizationId, { featureFlags: { grants: { csvImportExport: true } } });
    expect((await api("GET", exportPath, { cookie })).status).toBe(200);
    await api("PATCH", settings, { cookie, body: { featureFlags: { csvImportExport: false } } });
    const off = await api("GET", exportPath, { cookie });
    expect(off.body.error.message).toMatch(/turned off/);
    await api("PATCH", settings, { cookie, body: { featureFlags: { csvImportExport: true } } });
    expect((await api("GET", exportPath, { cookie })).status).toBe(200);
  });

  it("falls back to FREE once a subscription lapses", () => {
    const end = new Date("2026-01-31T00:00:00Z");
    const at = (days: number) => new Date(end.getTime() + days * DAY);
    const sub = (status: "ACTIVE" | "PAST_DUE" | "CANCELLED" | "TRIALING") => ({ planTier: "PRO" as const, status, currentPeriodEnd: end });
    expect(effectiveTier(sub("ACTIVE"), at(6))).toBe("PRO");
    expect(effectiveTier(sub("ACTIVE"), at(8))).toBe("FREE");
    expect(effectiveTier(sub("PAST_DUE"), at(6))).toBe("PRO");
    expect(effectiveTier(sub("CANCELLED"), at(-1))).toBe("PRO");
    expect(effectiveTier(sub("CANCELLED"), at(1))).toBe("FREE");
    expect(effectiveTier(sub("TRIALING"), at(1))).toBe("FREE");
  });
});

describe("manual plan changes", () => {
  const world = useWorld({ BILLING_MANUAL_PLAN_CHANGES: "false" });
  it("cannot be used to upgrade for free when the seam is closed", async () => {
    const team = await world.current.createTeam("closed", "FREE");
    const response = await api("PATCH", `/api/workspaces/${team.organizationId}/billing/plan`, {
      cookie: team.people.OWNER.cookie,
      body: { planTier: "ENTERPRISE" },
    });
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("MANUAL_BILLING_DISABLED");
  });
});
