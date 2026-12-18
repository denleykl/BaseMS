import { describe, expect, it } from "vitest";
import { UniqueConstraintError, type Insert, type StoreRepositories } from "@/db/store.interface";
import type { StarterRecord } from "@/domain/types";
import { useWorld } from "./helpers/world";

/** Behaviour both drivers must share. `npm run test:postgres` runs this on PostgreSQL. */
describe("Store contract", () => {
  const world = useWorld();
  const store = () => world.current.app.store;
  const org = (slug: string) => store().organizations.create({ name: slug, slug, archivedAt: null });
  const record = (organizationId: string, code: string): Insert<StarterRecord> => ({
    organizationId, code, title: code, status: "DRAFT", summary: null, amountKes: 1, tags: ["a"], metadata: { nested: [1, null, "x"] },
    createdById: null, updatedById: null, archivedAt: null,
  });

  it("rolls back everything when the work throws", async () => {
    const { id } = await org("rollback");
    await expect(
      store().transaction(async (tx) => {
        await tx.records.create(record(id, "R-1"));
        expect(await tx.records.countLive(id)).toBe(1);
        expect(await store().records.countLive(id)).toBe(0);
        throw new Error("abort");
      }),
    ).rejects.toThrow("abort");
    expect(await store().records.countLive(id)).toBe(0);
  });

  it("reports unique violations with their fields and poisons the transaction", async () => {
    const { id } = await org("unique");
    await store().records.create(record(id, "U-1"));
    await expect(store().records.create(record(id, "U-1"))).rejects.toBeInstanceOf(UniqueConstraintError);
    const other = await org("unique-2");
    await expect(store().records.create(record(other.id, "U-1"))).resolves.toMatchObject({ code: "U-1" });
    const error = await store().organizations.create({ name: "x", slug: "unique", archivedAt: null }).catch((e: unknown) => e);
    expect(error).toMatchObject({ fields: ["slug"] });
    await expect(
      store().transaction(async (tx) => {
        await tx.records.create(record(id, "U-1")).catch(() => undefined);
        await tx.records.create(record(id, "U-2"));
      }),
    ).rejects.toThrow();
    expect(await store().records.countLive(id)).toBe(1);
  });

  it("makes a concurrent duplicate insert wait for the first transaction", async () => {
    const { id } = await org("waiters");
    const attempt = (fail: boolean) => store().transaction(async (tx: StoreRepositories) => {
      await tx.records.create(record(id, "W-1"));
      await new Promise((resolve) => setTimeout(resolve, 30));
      if (fail) throw new Error("first fails");
      return "ok";
    });
    const [first, second] = await Promise.allSettled([attempt(true), attempt(false)]);
    expect([first.status, second.status]).toEqual(["rejected", "fulfilled"]);
  });

  it("serialises lockForUpdate holders", async () => {
    const { id } = await org("locks");
    const order: string[] = [];
    const hold = (name: string) => store().transaction(async (tx) => {
      await tx.organizations.lockForUpdate(id);
      order.push(`${name}:in`);
      await new Promise((resolve) => setTimeout(resolve, 20));
      order.push(`${name}:out`);
    });
    await Promise.all([hold("a"), hold("b")]);
    expect(order[0]?.replace("in", "out")).toBe(order[1]);
    expect(order[2]?.replace("in", "out")).toBe(order[3]);
  });

  it("round-trips JSON, arrays, dates, and nulls", async () => {
    const { id } = await org("types");
    const archivedAt = new Date("2026-02-03T04:05:06.789Z");
    const created = await store().records.create({ ...record(id, "T-1"), archivedAt, status: "ARCHIVED" });
    const found = await store().records.findById(id, created.id);
    expect(found).toEqual(created);
    expect(found?.archivedAt?.toISOString()).toBe(archivedAt.toISOString());
    expect(found?.metadata).toEqual({ nested: [1, null, "x"] });
    await store().verifications.create({ identifier: "k:1", value: "v", expiresAt: new Date(Date.now() + 1_000) });
    expect((await store().verifications.consume("k:1", new Date()))?.value).toBe("v");
    expect(await store().verifications.consume("k:1", new Date())).toBeNull();
    await store().verifications.create({ identifier: "k:2", value: "v", expiresAt: new Date(Date.now() - 1) });
    expect(await store().verifications.consume("k:2", new Date())).toBeNull();
  });

  it("rejects rows for a workspace that does not exist", async () => {
    await expect(store().records.create(record("missing", "X"))).rejects.toThrow();
  });
});
