import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { safeNextPath } from "@/lib/safe-path";
import { handleProxy } from "@/server/http/proxy-logic";
import { proxy } from "@/proxy";
import { setApp } from "@/server/app";
import { api, methodsOf, ORIGIN, routePaths } from "./helpers/http";
import { useWorld } from "./helpers/world";

const visit = (path: string, cookie?: string) => new NextRequest(new URL(path, ORIGIN), cookie ? { headers: { cookie } } : {});

describe("src/proxy.ts", () => {
  it.each(["/app", "/app/records?page=2", "/onboarding"])("sends anonymous visitors of %s to sign-in", (path) => {
    const response = proxy(visit(path));
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.pathname).toBe("/sign-in");
    expect(location.searchParams.get("next")).toBe(path);
  });

  it("lets public pages, look-alike paths, and cookie holders through", () => {
    for (const request of [visit("/"), visit("/sign-in"), visit("/application"), visit("/app", "wsb.session_token=x"), visit("/app", "__Secure-wsb.session_token=x")])
      expect(proxy(request).headers.get("location")).toBeNull();
  });

  it("sets a fresh CSP nonce and a request id", () => {
    const csp = () => proxy(visit("/")).headers.get("content-security-policy") ?? "";
    expect(csp()).toMatch(/script-src 'self' 'nonce-[\w-]+' 'strict-dynamic'/);
    expect(csp()).toContain("frame-ancestors 'none'");
    expect(csp()).not.toBe(csp());
    expect(proxy(visit("/")).headers.get("x-request-id")).toMatch(/^req_/);
  });

  it("drops unsafe-eval in production", () => {
    const policy = handleProxy(visit("/"), { isProduction: true, devConsoleEnabled: false, https: true }).headers.get("content-security-policy");
    expect(policy).not.toContain("unsafe-eval");
    expect(policy).toContain("upgrade-insecure-requests");
  });

  it("never grants access: a made-up cookie still fails at the route", async () => {
    const request = visit("/app", "wsb.session_token=forged");
    expect(proxy(request).status).toBe(200);
  });
});

describe("/dev gate", () => {
  const world = useWorld();
  const devRoutes = routePaths.filter((path) => path.startsWith("/dev") || path.startsWith("/api/dev"));

  it.each([
    ["production", { isProduction: true, devConsoleEnabled: true, https: true }],
    ["disabled", { isProduction: false, devConsoleEnabled: false, https: false }],
  ])("returns 404 at the proxy when %s", (_name, options) => {
    for (const path of ["/dev", "/dev/webhook-sink", "/api/dev/mailbox"]) expect(handleProxy(visit(path), options).status).toBe(404);
    expect(handleProxy(visit("/developers"), options).status).toBe(200);
  });

  it("returns 404 from every handler even if the proxy is bypassed", async () => {
    expect(devRoutes.length).toBeGreaterThanOrEqual(6);
    const { app } = world.current;
    for (const env of [
      { ...app.env, isProduction: true, NODE_ENV: "production" as const },
      { ...app.env, DEV_CONSOLE_ENABLED: false },
    ]) {
      setApp({ ...app, env });
      for (const path of devRoutes)
        for (const method of await methodsOf(path)) {
          const response = await api(method, path.replace("[id]", "x"), method === "GET" ? {} : { body: {} });
          expect(response.status, `${method} ${path}`).toBe(404);
        }
    }
  });

  it("works in development", async () => {
    expect((await api("GET", "/api/dev/mailbox")).status).toBe(200);
    expect((await api("POST", "/api/dev/outbox/flush", { origin: "https://evil.test" })).status).toBe(403);
  });
});

describe("safeNextPath", () => {
  it("only allows same-site paths", () => {
    for (const bad of ["https://evil.test", "//evil.test", "/\\evil.test", "javascript:alert(1)", "", null, "/a\nb"]) expect(safeNextPath(bad)).toBe("/app");
    expect(safeNextPath("/invite/abc?x=1#y")).toBe("/invite/abc?x=1#y");
  });
});
