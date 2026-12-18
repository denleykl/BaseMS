import { describe, expect, it } from "vitest";
import { canTransition } from "@/domain/recordStateMachine";
import { RECORD_STATUSES } from "@/domain/types";
import { csvCell, parseCsv, toCsv } from "@/lib/csv";
import { formatKes, formatMinor, parseWholeAmount } from "@/lib/money";
import { api } from "./helpers/http";
import { useWorld } from "./helpers/world";

describe("state machine", () => {
  it("allows exactly the documented transitions", () => {
    const allowed = RECORD_STATUSES.flatMap((from) =>
      RECORD_STATUSES.filter((to) => canTransition(from, to)).map((to) => `${from}>${to}`),
    );
    expect(allowed).toEqual(["DRAFT>ACTIVE", "DRAFT>ARCHIVED", "ACTIVE>DRAFT", "ACTIVE>ARCHIVED"]);
  });
});

describe("csv helper", () => {
  it.each([
    ["=CMD|'/C calc'!A0", "'=CMD|'/C calc'!A0"],
    ["+1+1", "'+1+1"],
    ["-2+3", "'-2+3"],
    ["@SUM(A1)", "'@SUM(A1)"],
    ["  =1+1", "'  =1+1"],
    ["\t=1", `"'\t=1"`],
    ["\r=1", `"'\r=1"`],
    ['=HYPERLINK("http://x","y")', `"'=HYPERLINK(""http://x"",""y"")"`],
    ["plain", "plain"],
    ["a-b=c", "a-b=c"],
  ])("neutralizes %j", (input, expected) => {
    expect(csvCell(input)).toBe(expected);
  });

  it("leaves real numbers alone", () => {
    expect(csvCell(-5)).toBe("-5");
  });

  it("round-trips quotes, commas, and newlines", () => {
    const cells = ['say "hi"', "a,b", "two\nlines", ""];
    expect(parseCsv(toCsv(["a", "b", "c", "d"], [cells]))[1]?.cells).toEqual(cells);
    expect(() => parseCsv('a,"unclosed')).toThrow(/never closed/);
  });
});

describe("integer money", () => {
  it("formats and parses without fractions", () => {
    expect(formatMinor(950_000, "KES")).toBe("KES 9,500.00");
    expect(formatMinor(5, "KES")).toBe("KES 0.05");
    expect(formatMinor(1_500, "UGX")).toBe("UGX 1,500");
    expect(formatKes(1_234_567)).toBe("KES 1,234,567");
    expect(parseWholeAmount("2,500")).toBe(2_500);
    expect(parseWholeAmount("2.5")).toBeNull();
    expect(parseWholeAmount("-1")).toBeNull();
    expect(() => formatMinor(1.5, "KES")).toThrow(RangeError);
  });
});

describe("records over HTTP", () => {
  const world = useWorld();

  it("walks create, edit, archive, restore", async () => {
    const team = await world.current.createTeam("life");
    const { cookie } = team.people.OWNER;
    const base = `/api/workspaces/${team.organizationId}/records`;
    const created = await api("POST", base, {
      cookie,
      body: { code: "a-1", title: " First ", amountKes: 2_500, tags: ["North", "north"], metadata: { a: 1 } },
    });
    expect(created.body).toMatchObject({ code: "A-1", title: "First", status: "DRAFT", amountKes: 2_500, tags: ["north"] });
    const url = `${base}/${created.body.id}`;

    expect((await api("POST", base, { cookie, body: { code: "A-1", title: "Again" } })).body.error.code).toBe("DUPLICATE_CODE");
    for (const amountKes of [10.5, -1, 2_147_483_648, "100"])
      expect((await api("POST", base, { cookie, body: { code: "BAD", title: "x", amountKes } })).status).toBe(400);

    expect((await api("PATCH", url, { cookie, body: { status: "ACTIVE" } })).body.status).toBe("ACTIVE");
    const archived = await api("DELETE", url, { cookie });
    expect(archived.body).toMatchObject({ status: "ARCHIVED" });
    expect(archived.body.archivedAt).not.toBeNull();
    expect((await api("DELETE", url, { cookie })).status).toBe(409);
    expect((await api("PATCH", url, { cookie, body: { title: "Edit" } })).status).toBe(409);
    expect((await api("PATCH", url, { cookie, body: { status: "ACTIVE" } })).status).toBe(409);

    expect((await api("GET", base, { cookie })).body.pagination.total).toBe(0);
    expect((await api("GET", `${base}?archived=only`, { cookie })).body.pagination.total).toBe(1);
    expect((await api("POST", `${url}/restore`, { cookie })).body).toMatchObject({ status: "DRAFT", archivedAt: null });
    expect((await api("POST", `${url}/restore`, { cookie })).status).toBe(409);
  });

  it("searches, filters, and paginates", async () => {
    const team = await world.current.createTeam("find");
    const { cookie } = team.people.VIEWER;
    for (let i = 1; i <= 5; i += 1)
      await world.current.createRecord(team, `F-${i}`, { tags: i % 2 ? ["odd"] : ["even"], status: i > 3 ? "ACTIVE" : "DRAFT" });
    const base = `/api/workspaces/${team.organizationId}/records`;
    const page = await api("GET", `${base}?pageSize=2&page=3`, { cookie });
    expect(page.body.pagination).toEqual({ page: 3, pageSize: 2, total: 5, totalPages: 3 });
    expect(page.body.data).toHaveLength(1);
    expect((await api("GET", `${base}?search=f-4`, { cookie })).body.pagination.total).toBe(1);
    expect((await api("GET", `${base}?tag=odd&status=ACTIVE`, { cookie })).body.data.map((r) => r.code)).toEqual(["F-5"]);
    expect((await api("GET", `${base}?pageSize=1000`, { cookie })).status).toBe(400);
  });

  it("applies bulk actions and explains what it skipped", async () => {
    const team = await world.current.createTeam("bulk");
    const { cookie } = team.people.ADMIN;
    const ids = [await world.current.createRecord(team, "B-1"), await world.current.createRecord(team, "B-2", { status: "ACTIVE" })];
    const bulk = (action: string) => api("POST", `/api/workspaces/${team.organizationId}/records/bulk`, { cookie, body: { ids, action } });
    expect((await bulk("activate")).body).toMatchObject({ updated: 1, skipped: [{ id: ids[1] }] });
    expect((await bulk("archive")).body).toEqual({ updated: 2, skipped: [] });
    expect((await bulk("draft")).body.updated).toBe(0);
    expect((await bulk("restore")).body.updated).toBe(2);
  });

  it("imports a valid file and neutralizes formulas on export", async () => {
    const team = await world.current.createTeam("csv");
    const { cookie } = team.people.OWNER;
    const base = `/api/workspaces/${team.organizationId}/records`;
    const csv = [
      "Code,Title,Status,Summary,AmountKes,Tags",
      'C-1,"Comma, quoted",active,,"2,500",north;south',
      "C-2,\"=CMD|'/C calc'!A0\",,@danger,,",
    ].join("\r\n");
    const dry = await api("POST", `${base}/import`, { cookie, body: { csv, dryRun: true } });
    expect(dry.body).toMatchObject({ created: 0, totalRows: 2, errors: [] });
    expect((await api("GET", base, { cookie })).body.pagination.total).toBe(0);
    expect((await api("POST", `${base}/import`, { cookie, body: { csv } })).body).toMatchObject({ created: 2 });

    const exported = await api("GET", `${base}/export`, { cookie });
    expect(exported.headers.get("content-disposition")).toMatch(/attachment; filename="csv-records-.*\.csv"/);
    const rows = parseCsv(exported.text);
    const dangerous = rows.find((row) => row.cells[0] === "C-2");
    expect(dangerous?.cells[1]).toBe("'=CMD|'/C calc'!A0");
    expect(dangerous?.cells[3]).toBe("'@danger");
    for (const row of rows.slice(1)) for (const cell of row.cells) expect(cell).not.toMatch(/^[=+@\t\r]/);

    // Exported files import back to the original text.
    const other = await world.current.createTeam("csv-copy");
    const copy = await api("POST", `/api/workspaces/${other.organizationId}/records/import`, {
      cookie: other.people.OWNER.cookie,
      body: { csv: exported.text },
    });
    expect(copy.body.created).toBe(2);
    const { items } = await world.current.app.store.records.list(other.organizationId, { search: "C-2" }, { page: 1, pageSize: 1 });
    expect(items[0]?.title).toBe("=CMD|'/C calc'!A0");
  });

  it("writes nothing when any row is bad and returns a report", async () => {
    const team = await world.current.createTeam("bad-csv");
    const { cookie } = team.people.OWNER;
    const base = `/api/workspaces/${team.organizationId}/records`;
    await world.current.createRecord(team, "TAKEN");
    const csv = ["code,title,amountKes,status", "OK-1,Fine,100,", ",No code,1,", "X-2,Float,10.5,", "OK-1,Dupe,1,", "TAKEN,Exists,1,", "X-3,Bad,1,ARCHIVED"].join("\n");
    const result = await api("POST", `${base}/import`, { cookie, body: { csv } });
    expect(result.status).toBe(422);
    expect(result.body.created).toBe(0);
    expect(result.body.errors.map((e) => [e.line, e.field])).toEqual([
      [3, "code"],
      [4, "amountKes"],
      [5, "code"],
      [6, "code"],
      [7, "status"],
    ]);
    const report = parseCsv(result.body.errorReportCsv);
    expect(report[0]?.cells).toEqual(["code", "title", "amountKes", "status", "line", "error"]);
    expect(report).toHaveLength(6);
    expect((await api("GET", base, { cookie })).body.pagination.total).toBe(1);
    expect((await api("POST", `${base}/import`, { cookie, body: { csv: "name\nx" } })).status).toBe(400);
  });

  it("checks the quota for the whole file before writing", async () => {
    const team = await world.current.createTeam("cap", "FREE");
    const { store } = world.current.app;
    await store.settings.update(team.organizationId, { featureFlags: { grants: { csvImportExport: true } } });
    const csv = ["code,title", ...Array.from({ length: 51 }, (_, i) => `Q-${i},Row`)].join("\n");
    const result = await api("POST", `/api/workspaces/${team.organizationId}/records/import`, {
      cookie: team.people.OWNER.cookie,
      body: { csv },
    });
    expect(result.status).toBe(402);
    expect(await store.records.countLive(team.organizationId)).toBe(0);
  });
});
