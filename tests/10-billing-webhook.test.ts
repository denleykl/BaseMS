import { describe, expect, it } from "vitest";
import { signWebhook } from "@/client/webhook-signature";
import { api } from "./helpers/http";
import { useWorld, type Team } from "./helpers/world";

const SECRET = "dev-billing-webhook-secret";

describe("billing webhook seam", () => {
  const world = useWorld();

  const payment = (team: Team, data: object = {}, extra: object = {}) => ({
    eventId: "evt_mpesa_1",
    type: "payment.succeeded",
    occurredAt: world.current.clock.now.toISOString(),
    data: { organizationId: team.organizationId, amountMinor: 950_000, currency: "KES", planTier: "PRO", reference: "SGR7ABC123", ...data },
    ...extra,
  });

  function send(event: { eventId: string }, options: { secret?: string; tamper?: (body: string) => string; ageSeconds?: number; headerId?: string; provider?: string } = {}) {
    const rawBody = JSON.stringify(event);
    const timestamp = Math.floor(world.current.clock.now.getTime() / 1000) - (options.ageSeconds ?? 0);
    const headers = signWebhook({ rawBody, secret: options.secret ?? SECRET, eventId: options.headerId ?? event.eventId, timestamp });
    return api("POST", `/api/webhooks/billing/${options.provider ?? "mpesa-daraja-kit"}`, {
      rawBody: options.tamper ? options.tamper(rawBody) : rawBody,
      headers: { ...headers },
      origin: null,
    });
  }
  const subscription = (team: Team) => world.current.app.store.subscriptions.findByOrganization(team.organizationId);

  it("upgrades the plan, writes the ledger and audit log, and notifies", async () => {
    const team = await world.current.createTeam("payer", "FREE");
    const response = await send(payment(team));
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ received: true, eventId: "evt_mpesa_1", status: "PROCESSED", reason: null });
    const sub = await subscription(team);
    expect(sub).toMatchObject({ planTier: "PRO", status: "ACTIVE", externalProvider: "mpesa-daraja-kit", externalRef: "SGR7ABC123" });
    expect(sub?.currentPeriodEnd?.getTime()).toBe(world.current.clock.now.getTime() + 30 * 86_400_000);
    const billing = await api("GET", `/api/workspaces/${team.organizationId}/billing`, { cookie: team.people.OWNER.cookie });
    expect(billing.body.events[0]).toMatchObject({ amountMinor: 950_000, amountLabel: "KES 9,500.00", status: "PROCESSED" });
    expect(billing.body.subscription.planTier).toBe("PRO");
    const audit = await world.current.app.store.auditLogs.list(team.organizationId, { action: "billing.subscription_updated" }, { page: 1, pageSize: 5 });
    expect(audit.items[0]).toMatchObject({ actorUserId: null, beforeJson: { planTier: "FREE" }, afterJson: { planTier: "PRO" } });
  });

  it("treats duplicates as no-ops, even in parallel, and rejects a reused id", async () => {
    const team = await world.current.createTeam("twice", "FREE");
    const event = payment(team);
    const burst = await Promise.all([send(event), send(event), send(event)]);
    expect(burst.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(burst.filter((r) => r.headers.get("idempotency-replayed") === "true")).toHaveLength(2);
    expect(new Set(burst.map((r) => r.text)).size).toBe(1);
    expect(await world.current.app.store.billingEvents.list(team.organizationId, 10)).toHaveLength(1);
    const end = (await subscription(team))?.currentPeriodEnd?.getTime();
    expect(end).toBe(world.current.clock.now.getTime() + 30 * 86_400_000);
    const changed = await send(payment(team, { amountMinor: 960_000 }));
    expect(changed.status).toBe(409);
    expect(changed.body.error.code).toBe("IDEMPOTENCY_CONFLICT");
  });

  it("rejects bad signatures, stale timestamps, and unknown providers without a trace", async () => {
    const team = await world.current.createTeam("forged", "FREE");
    const event = payment(team);
    for (const call of [
      send(event, { secret: "wrong" }),
      send(event, { tamper: (body) => body.replace("950000", "950001") }),
      send(event, { ageSeconds: 301 }),
      send(event, { ageSeconds: -301 }),
      api("POST", "/api/webhooks/billing/mpesa-daraja-kit", { body: event }),
    ]) {
      const response = await call;
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe("INVALID_SIGNATURE");
    }
    expect((await send(event, { provider: "paystack" })).status).toBe(404);
    expect(await world.current.app.store.billingEvents.list(team.organizationId, 10)).toHaveLength(0);
    expect((await subscription(team))?.planTier).toBe("FREE");
  });

  it("cannot be replayed by changing the unsigned event-id header", async () => {
    const team = await world.current.createTeam("replayer", "FREE");
    await send(payment(team));
    const response = await send(payment(team), { headerId: "evt_fresh_id" });
    expect(response.status).toBe(400);
    expect(await world.current.app.store.billingEvents.list(team.organizationId, 10)).toHaveLength(1);
  });

  it("records but does not honour underpayment or the wrong currency", async () => {
    const team = await world.current.createTeam("short", "FREE");
    const under = await send(payment(team, { amountMinor: 100 }));
    expect(under.body).toMatchObject({ status: "REJECTED", reason: expect.stringMatching(/below/) });
    const foreign = await send(payment(team, { currency: "USD" }, { eventId: "evt_mpesa_2" }));
    expect(foreign.body.status).toBe("REJECTED");
    expect((await subscription(team))?.planTier).toBe("FREE");
    expect(await world.current.app.store.billingEvents.list(team.organizationId, 10)).toHaveLength(2);
  });

  it("validates integer amounts, shape, and the workspace", async () => {
    const team = await world.current.createTeam("shape", "FREE");
    for (const data of [{ amountMinor: 10.5 }, { amountMinor: -1 }, { amountMinor: "950000" }, { currency: "kes" }, { planTier: "GOLD" }])
      expect((await send(payment(team, data))).status, JSON.stringify(data)).toBe(400);
    expect((await send(payment(team, { organizationId: "missing" }))).status).toBe(422);
  });

  it("renews from the current period end, then handles failure, stale events, and cancellation", async () => {
    const team = await world.current.createTeam("cycle", "FREE");
    const { clock } = world.current;
    await send(payment(team));
    const firstEnd = (await subscription(team))?.currentPeriodEnd?.getTime() ?? 0;
    clock.advance(86_400_000);
    await send(payment(team, {}, { eventId: "e2" }));
    expect((await subscription(team))?.currentPeriodEnd?.getTime()).toBe(firstEnd + 30 * 86_400_000);

    const old = new Date(clock.now.getTime() - 5 * 86_400_000).toISOString();
    const stale = await send(payment(team, { amountMinor: 0 }, { eventId: "e3", type: "payment.failed", occurredAt: old }));
    expect(stale.body.status).toBe("IGNORED");
    expect((await subscription(team))?.status).toBe("ACTIVE");

    clock.advance(1_000);
    await send(payment(team, { amountMinor: 0 }, { eventId: "e4", type: "payment.failed" }));
    expect((await subscription(team))?.status).toBe("PAST_DUE");
    clock.advance(1_000);
    await send(payment(team, { amountMinor: 0 }, { eventId: "e5", type: "subscription.cancelled" }));
    expect((await subscription(team))?.status).toBe("CANCELLED");
    expect((await send(payment(team, {}, { eventId: "e6", type: "invoice.created" }))).body.status).toBe("IGNORED");
  });
});
