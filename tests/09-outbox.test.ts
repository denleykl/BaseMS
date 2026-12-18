import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { signWebhook, verifyWebhookSignature } from "@/client/webhook-signature";
import { backoffMs } from "@/server/workers/outboxDispatcher";
import { createWebhookTransport, isPrivateAddress, webhookUrlProblem } from "@/server/workers/webhookTransport";
import { api } from "./helpers/http";
import { useWorld, type Team } from "./helpers/world";

describe("signature format", () => {
  const secret = "whsec_test";
  const rawBody = '{"id":"evt_1"}';
  const now = 1_700_000_000;

  it("matches an independently computed HMAC", () => {
    const headers = signWebhook({ rawBody, secret, eventId: "evt_1", timestamp: now });
    const hex = createHmac("sha256", secret).update(`${now}.${rawBody}`).digest("hex");
    expect(headers).toEqual({
      "X-Webhook-Event-Id": "evt_1",
      "X-Webhook-Timestamp": String(now),
      "X-Webhook-Signature": `t=${now},v1=${hex}`,
    });
    // openssl dgst -sha256 -hmac whsec_test over "1700000000.{"id":"evt_1"}"
    expect(hex).toBe("c89214b5b5da833daed6f0b8c5bb6bd58cea9022bd80ccc78230f3942d632925");
  });

  const signed = signWebhook({ rawBody, secret, eventId: "evt_1", timestamp: now });
  it.each([
    ["valid", {}, true],
    ["tampered body", { rawBody: '{"id":"evt_2"}' }, "signature_mismatch"],
    ["wrong secret", { secret: "other" }, "signature_mismatch"],
    ["exactly at the window", { now: now + 300 }, true],
    ["stale", { now: now + 301 }, "timestamp_outside_window"],
    ["from the future", { now: now - 301 }, "timestamp_outside_window"],
    ["no headers", { headers: {} }, "missing_headers"],
    ["garbled", { headers: { ...signed, "X-Webhook-Signature": "v1=zz" } }, "malformed_signature"],
    ["timestamp header swapped", { headers: { ...signed, "X-Webhook-Timestamp": String(now + 1) } }, "timestamp_mismatch"],
  ])("%s", (_name, override, expected) => {
    const result = verifyWebhookSignature({ rawBody, headers: signed, secret, now, ...override });
    expect(result.valid ? true : result.reason).toBe(expected);
  });

  it("accepts any of several signatures during secret rotation", () => {
    const old = signWebhook({ rawBody, secret: "old", eventId: "evt_1", timestamp: now })["X-Webhook-Signature"];
    const both = `${signed["X-Webhook-Signature"]},${old.split(",")[1]}`;
    expect(verifyWebhookSignature({ rawBody, secret: "old", now, headers: { ...signed, "X-Webhook-Signature": both } }).valid).toBe(true);
  });
});

describe("dispatcher", () => {
  const world = useWorld({ OUTBOX_MAX_ATTEMPTS: "3" });

  async function subscribe(team: Team) {
    const response = await api("POST", `/api/workspaces/${team.organizationId}/webhooks`, {
      cookie: team.people.OWNER.cookie,
      body: { url: "https://hooks.example.com/in", subscribedEvents: ["record.created"] },
    });
    return response.body.signingSecret;
  }
  const deliveries = async (team: Team) =>
    (await api("GET", `/api/workspaces/${team.organizationId}/webhooks`, { cookie: team.people.OWNER.cookie })).body.deliveries;

  it("delivers a signed event a receiver can verify", async () => {
    const team = await world.current.createTeam("sender");
    const secret = await subscribe(team);
    const recordId = await world.current.createRecord(team, "W-1");
    expect(await world.current.app.dispatcher.dispatchOnce()).toEqual({ claimed: 1, delivered: 1, retried: 0, deadLettered: 0 });
    const [call] = world.current.sent;
    if (!call) throw new Error("nothing sent");
    const event = JSON.parse(call.body) as { id: string; type: string; organizationId: string; data: { id: string } };
    expect(event).toMatchObject({ type: "record.created", organizationId: team.organizationId, data: { id: recordId } });
    const now = Math.floor(world.current.clock.now.getTime() / 1000);
    expect(verifyWebhookSignature({ rawBody: call.body, headers: call.headers, secret, now })).toEqual({
      valid: true,
      eventId: event.id,
      timestamp: now,
    });
    expect(verifyWebhookSignature({ rawBody: call.body.replace("W-1", "W-2"), headers: call.headers, secret, now }).valid).toBe(false);
    expect((await deliveries(team))[0]).toMatchObject({ status: "DELIVERED", attempts: 1 });
  });

  it("stores the signing secret encrypted and never lists it", async () => {
    const team = await world.current.createTeam("sealed");
    const secret = await subscribe(team);
    const [row] = await world.current.app.store.webhookEndpoints.list(team.organizationId);
    expect(row?.signingSecretEncrypted).toMatch(/^v1\./);
    expect(JSON.stringify(row)).not.toContain(secret);
    const listed = await api("GET", `/api/workspaces/${team.organizationId}/webhooks`, { cookie: team.people.OWNER.cookie });
    expect(listed.text).not.toMatch(/whsec_|signingSecret/);
  });

  it("never lets two workers claim the same row", async () => {
    const team = await world.current.createTeam("lease");
    await subscribe(team);
    for (let i = 0; i < 6; i += 1) await world.current.createRecord(team, `L-${i}`);
    const { dispatcher } = world.current.app;
    const runs = await Promise.all([dispatcher.dispatchOnce(), dispatcher.dispatchOnce(), dispatcher.dispatchOnce()]);
    expect(runs.reduce((sum, run) => sum + run.delivered, 0)).toBe(6);
    expect(new Set(world.current.sent.map((call) => call.headers["X-Webhook-Event-Id"])).size).toBe(6);
    expect(world.current.sent).toHaveLength(6);
  });

  it("reclaims rows whose worker died", async () => {
    const team = await world.current.createTeam("crash");
    await subscribe(team);
    await world.current.createRecord(team, "C-1");
    const { store, dispatcher } = world.current.app;
    const { clock } = world.current;
    const [claimed] = await store.outbox.claim({ now: clock.now, leaseToken: "dead-worker", lockedUntil: new Date(clock.now.getTime() + 60_000), limit: 5 });
    expect((await dispatcher.dispatchOnce()).claimed).toBe(0);
    clock.advance(61_000);
    expect((await dispatcher.dispatchOnce()).delivered).toBe(1);
    expect(await store.outbox.settle(claimed?.id ?? "", "dead-worker", { status: "PENDING" })).toBe(false);
  });

  it("backs off, dead-letters, notifies, and replays with the same event id", async () => {
    const team = await world.current.createTeam("flaky");
    await subscribe(team);
    await world.current.createRecord(team, "D-1");
    const { dispatcher, store } = world.current.app;
    const { clock, receiver, sent } = world.current;
    receiver.respond = () => 503;

    expect(await dispatcher.dispatchOnce()).toMatchObject({ retried: 1 });
    const [waiting] = await store.outbox.list(team.organizationId, { limit: 1 });
    expect(waiting?.lastError).toBe("Endpoint responded 503");
    const delay = (waiting?.nextAttemptAt.getTime() ?? 0) - clock.now.getTime();
    expect(delay).toBeGreaterThanOrEqual(7_500);
    expect(delay).toBeLessThanOrEqual(15_000);
    expect((await dispatcher.dispatchOnce()).claimed).toBe(0);

    clock.advance(15_000);
    receiver.respond = () => new Error("ECONNREFUSED");
    expect(await dispatcher.dispatchOnce()).toMatchObject({ retried: 1 });
    clock.advance(30_000);
    expect(await dispatcher.dispatchOnce()).toMatchObject({ deadLettered: 1 });
    clock.advance(3_600_000);
    expect((await dispatcher.dispatchOnce()).claimed).toBe(0);

    const bell = await api("GET", `/api/workspaces/${team.organizationId}/notifications?unread=true`, { cookie: team.people.ADMIN.cookie });
    expect(bell.body.data[0]?.title).toBe("A webhook could not be delivered");

    const replayPath = `/api/workspaces/${team.organizationId}/outbox/${waiting?.id}/replay`;
    expect((await api("POST", replayPath, { cookie: team.people.MEMBER.cookie })).status).toBe(403);
    const replayed = await api("POST", replayPath, { cookie: team.people.ADMIN.cookie });
    expect(replayed.status).toBe(202);
    expect((await api("POST", replayPath, { cookie: team.people.ADMIN.cookie })).body.error.code).toBe("ALREADY_QUEUED");
    receiver.respond = () => 200;
    expect((await dispatcher.dispatchOnce()).delivered).toBe(1);
    expect(new Set(sent.map((call) => call.headers["X-Webhook-Event-Id"])).size).toBe(1);
  });

  it("dead-letters at once when the endpoint is gone", async () => {
    const team = await world.current.createTeam("gone");
    await subscribe(team);
    await world.current.createRecord(team, "G-1");
    const [endpoint] = await world.current.app.store.webhookEndpoints.list(team.organizationId);
    await api("DELETE", `/api/workspaces/${team.organizationId}/webhooks/${endpoint?.id}`, { cookie: team.people.OWNER.cookie });
    expect((await world.current.app.dispatcher.dispatchOnce()).deadLettered).toBe(1);
    expect(world.current.sent).toHaveLength(0);
  });

  it("commits the event with the change, or not at all", async () => {
    const team = await world.current.createTeam("atomic");
    await subscribe(team);
    await world.current.createRecord(team, "A-1");
    const { store } = world.current.app;
    const before = (await store.outbox.list(team.organizationId, { limit: 50 })).length;
    await api("POST", `/api/workspaces/${team.organizationId}/records`, { cookie: team.people.OWNER.cookie, body: { code: "A-1", title: "dupe" } });
    expect(await store.outbox.list(team.organizationId, { limit: 50 })).toHaveLength(before);
  });

  it("routes EMAIL and SMS rows to their notifiers", async () => {
    const { store, dispatcher, mailbox } = world.current.app;
    const row = { organizationId: null, eventType: "test", status: "PENDING" as const, attempts: 0, maxAttempts: 3, nextAttemptAt: world.current.clock.now, leaseToken: null, lockedUntil: null, lastError: null, deliveredAt: null };
    await store.outbox.enqueue([{ ...row, eventId: "sms_1", channel: "SMS", target: "+254700000000", payloadJson: { body: "Habari" } }]);
    expect((await dispatcher.dispatchOnce()).delivered).toBe(1);
    expect(mailbox.list()[0]).toMatchObject({ channel: "SMS", to: "+254700000000", text: "Habari" });
  });

  it("grows the delay exponentially up to an hour", () => {
    const max = (attempt: number) => backoffMs(attempt, () => 1);
    expect([1, 2, 3, 4].map(max)).toEqual([15_000, 30_000, 60_000, 120_000]);
    expect(max(30)).toBe(3_600_000);
    expect(backoffMs(1, () => 0)).toBe(7_500);
  });
});

describe("webhook transport", () => {
  it("recognises private and reserved addresses", () => {
    for (const address of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "not-an-ip"])
      expect(isPrivateAddress(address), address).toBe(true);
    for (const address of ["8.8.8.8", "196.201.214.200", "2606:4700::1111"]) expect(isPrivateAddress(address), address).toBe(false);
  });

  it("validates endpoint URLs for production", () => {
    for (const url of ["http://example.com", "https://localhost/x", "https://127.0.0.1", "https://[::1]/", "https://2130706433/", "https://user:pw@example.com", "ftp://example.com", "nope", "https://db.internal"])
      expect(webhookUrlProblem(url, false), url).not.toBeNull();
    expect(webhookUrlProblem("https://example.com/hooks", false)).toBeNull();
    expect(webhookUrlProblem("http://localhost:3000/dev/webhook-sink", true)).toBeNull();
  });

  it("refuses private addresses at connect time, does not follow redirects, and times out", async () => {
    const server = createServer((request, response) => {
      if (request.url === "/redirect") response.writeHead(302, { Location: "/ok" }).end();
      else if (request.url === "/ok") response.writeHead(204).end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const call = (path: string, host: string, allowPrivateNetwork: boolean) =>
      createWebhookTransport({ allowPrivateNetwork }).post({ url: `http://${host}:${port}${path}`, body: "{}", headers: {}, timeoutMs: 300 });
    try {
      await expect(call("/ok", "127.0.0.1", false)).rejects.toThrow(/private or reserved/);
      await expect(call("/ok", "localhost", false)).rejects.toThrow(/private or reserved/);
      await expect(call("/ok", "127.0.0.1", true)).resolves.toEqual({ status: 204 });
      await expect(call("/redirect", "127.0.0.1", true)).resolves.toEqual({ status: 302 });
      await expect(call("/hang", "127.0.0.1", true)).rejects.toThrow(/Timed out after 300 ms/);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
