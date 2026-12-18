import { describe, expect, it } from "vitest";
import { SaasBaseApiError, SaasBaseClient } from "@/client";
import { api, ORIGIN } from "./helpers/http";
import { useWorld } from "./helpers/world";

/** Sends the SDK's real requests to the real handlers. */
const routed: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const headers = Object.fromEntries(new Headers(init?.headers).entries());
  const response = await api((init?.method ?? "GET") as "GET", `${url.pathname}${url.search}`, {
    headers,
    origin: null,
    ...(typeof init?.body === "string" ? { rawBody: init.body } : {}),
  });
  return new Response(response.text, { status: response.status, headers: response.headers });
};

describe("SaasBaseClient", () => {
  const world = useWorld();

  it("covers the record lifecycle, idempotency, and errors", async () => {
    const team = await world.current.createTeam("sdk");
    const { secret } = await world.current.createApiKey(team, ["records:read", "records:write", "records:delete", "audit:read"]);
    const client = new SaasBaseClient({ baseUrl: `${ORIGIN}/`, apiKey: secret, fetch: routed });
    expect((await client.me()).organization.slug).toBe("sdk");
    const input = { code: "SDK-1", title: "From the SDK", amountKes: 1_200 };
    const first = await client.records.create(input, { idempotencyKey: "sdk-key-0001" });
    const again = await client.records.create(input, { idempotencyKey: "sdk-key-0001" });
    expect([first.replayed, again.replayed, again.record.id]).toEqual([false, true, first.record.id]);
    expect((await client.records.update(first.record.id, { status: "ACTIVE" })).status).toBe("ACTIVE");
    expect((await client.records.list({ search: "sdk", pageSize: 5 })).pagination.total).toBe(1);
    expect((await client.records.archive(first.record.id)).status).toBe("ARCHIVED");
    expect((await client.auditLogs.list({ action: "record.archived" })).data).toHaveLength(1);
    const missing = await client.records.get("nope").catch((error: unknown) => error);
    expect(missing).toBeInstanceOf(SaasBaseApiError);
    expect(missing).toMatchObject({ status: 404, code: "NOT_FOUND", requestId: expect.stringMatching(/^req_/) });
    const offline = new SaasBaseClient({ baseUrl: ORIGIN, apiKey: secret, fetch: () => Promise.reject(new TypeError("down")) });
    await expect(offline.me()).rejects.toMatchObject({ status: 0, code: "NETWORK_ERROR" });
  });
});
