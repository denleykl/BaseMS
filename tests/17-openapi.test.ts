import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { methodsOf, routePaths } from "./helpers/http";

/** Keeps openapi.yaml honest: same public paths and methods as the code. */
describe("openapi.yaml", () => {
  it("documents every public route and nothing else", async () => {
    const documented = new Set<string>();
    let path = "";
    for (const line of readFileSync(new URL("../openapi.yaml", import.meta.url), "utf8").split(/\r?\n/)) {
      path = /^ {2}(\/api\/\S+):$/.exec(line)?.[1] ?? path;
      const method = /^ {4}(get|post|patch|delete):$/.exec(line)?.[1];
      if (method && path) documented.add(`${method.toUpperCase()} ${path}`);
    }
    const actual = new Set<string>();
    for (const route of routePaths.filter((item) => /^\/api\/(health|v1|webhooks)\//.test(item)))
      for (const method of await methodsOf(route)) actual.add(`${method} ${route.replace(/\[(\w+)\]/g, "{$1}")}`);
    expect([...documented].sort()).toEqual([...actual].sort());
  });
});
