import { NextRequest } from "next/server";
import type { RouteContext } from "@/server/http/handler";

type Method = "GET" | "POST" | "PATCH" | "DELETE";
type Handler = (request: NextRequest, context: RouteContext) => Promise<Response> | Response;
type RouteModule = Partial<Record<Method, Handler>>;

/** Every route file under src/app, matched the way Next.js matches them. */
const modules = import.meta.glob<RouteModule>("../../src/app/**/route.ts");
const routes = Object.entries(modules)
  .map(([file, load]) => {
    const segments = file.replace("../../src/app/", "").replace(/\/?route\.ts$/, "").split("/");
    return { segments, load, dynamic: segments.filter((segment) => segment.startsWith("[")).length };
  })
  // Static segments win over dynamic ones.
  .sort((a, b) => a.dynamic - b.dynamic);

export const routePaths = routes.map((route) => `/${route.segments.join("/")}`);

function match(pathname: string) {
  const parts = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  for (const route of routes) {
    const params: Record<string, string | string[]> = {};
    let matched = true;
    let index = 0;
    for (const segment of route.segments) {
      if (segment.startsWith("[...")) {
        params[segment.slice(4, -1)] = parts.slice(index);
        index = parts.length;
      } else if (segment.startsWith("[") && parts[index] !== undefined) {
        params[segment.slice(1, -1)] = parts[index] as string;
        index += 1;
      } else if (segment === parts[index]) {
        index += 1;
      } else {
        matched = false;
        break;
      }
    }
    if (matched && index === parts.length) return { route, params };
  }
  return null;
}

export const ORIGIN = "http://localhost:3000";

export interface ApiOptions {
  cookie?: string | undefined;
  apiKey?: string;
  body?: unknown;
  rawBody?: string;
  headers?: Record<string, string>;
  /** null leaves the Origin header out. */
  origin?: string | null;
}

export interface ApiResult<T = Json> {
  status: number;
  headers: Headers;
  text: string;
  body: T;
}
interface Row {
  id: string;
  code: string;
  slug: string;
  title: string;
  status: string;
  line: number;
  field: string;
}
/** The response fields the tests read. Absent ones fail the assertion that reads them. */
export interface Json extends Row {
  data: Row[];
  errors: Row[];
  events: Row[];
  deliveries: Row[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
  error: { code: string; message: string; details: unknown; requestId: string };
  organization: Row;
  apiKey: Row;
  subscription: { planTier: string };
  secret: string;
  signingSecret: string;
  archivedAt: string | null;
  created: number;
  updated: number;
  errorReportCsv: string;
}

/** Which HTTP methods a route file exports. */
export async function methodsOf(path: string): Promise<Method[]> {
  const route = routes.find((candidate) => `/${candidate.segments.join("/")}` === path);
  if (!route) throw new Error(`No route file at ${path}`);
  const exports = await route.load();
  return (["GET", "POST", "PATCH", "DELETE"] as const).filter((method) => method in exports);
}

/** Dispatches a real Request to the real route handler. */
export async function api<T = Json>(method: Method, path: string, options: ApiOptions = {}): Promise<ApiResult<T>> {
  const url = new URL(path, ORIGIN);
  const found = match(url.pathname);
  if (!found) throw new Error(`No route file matches ${url.pathname}`);
  const handler = (await found.route.load())[method];
  if (!handler) throw new Error(`${url.pathname} has no ${method} handler`);

  const headers = new Headers(options.headers);
  if (options.cookie) headers.set("cookie", options.cookie);
  if (options.apiKey) headers.set("authorization", `Bearer ${options.apiKey}`);
  if (options.origin !== null && method !== "GET" && !options.apiKey) headers.set("origin", options.origin ?? ORIGIN);
  const payload = options.rawBody ?? (options.body === undefined ? undefined : JSON.stringify(options.body));
  if (payload !== undefined && !headers.has("content-type")) headers.set("content-type", "application/json");

  const request = new NextRequest(url, { method, headers, ...(payload === undefined ? {} : { body: payload }) });
  const response = await handler(request, { params: Promise.resolve(found.params) });
  const text = await response.text();
  const isJson = (response.headers.get("content-type") ?? "").includes("json");
  return {
    status: response.status,
    headers: response.headers,
    text,
    body: (isJson && text ? JSON.parse(text) : {}) as T,
  };
}
