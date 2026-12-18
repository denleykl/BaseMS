import type { NextRequest } from "next/server";
import { RateLimitedError, NotFoundError } from "@/lib/errors";
import { getApp } from "../app";
import type { AuthSession } from "../auth/provider";
import type { App } from "../container";
import { resolveOrgContext, resolveSession } from "../tenancy/access";
import { assertPermission, type RequestMeta, type TenantContext } from "../tenancy/context";
import type { Permission } from "../tenancy/permissions";
import type { RateLimitBucket } from "./rate-limit";
import { assertSameOrigin, REQUEST_ID_HEADER, requestMeta } from "./request";
import { errorResponse } from "./responses";

type RouteParams = Record<string, string | string[] | undefined>;
export interface RouteContext {
  params: Promise<RouteParams>;
}
type RouteHandler = (request: NextRequest, context: RouteContext) => Promise<Response>;

export interface BaseArgs {
  app: App;
  request: NextRequest;
  meta: RequestMeta;
  /** Reads a dynamic segment, or 404s. */
  param: (name: string) => string;
}
export interface SessionArgs extends BaseArgs {
  session: AuthSession;
}
export interface TenantArgs extends BaseArgs {
  ctx: TenantContext;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export async function enforceLimit(app: App, bucket: RateLimitBucket, key: string): Promise<void> {
  const decision = await app.rateLimiter.consume(bucket, key);
  if (!decision.allowed) throw new RateLimitedError(decision.retryAfterSeconds);
}

/** Request id, error envelope, and access log. Adds no authentication: use a wrapper below for that. */
export function publicRoute(handle: (args: BaseArgs) => Promise<Response>): RouteHandler {
  return async (request, context) => {
    const app = await getApp();
    const meta = requestMeta(request.headers, app.env);
    const started = performance.now();
    let response: Response;
    try {
      const params = await context.params;
      response = await handle({
        app,
        request,
        meta,
        param: (name) => {
          const value = params[name];
          if (typeof value !== "string" || value.length === 0 || value.length > 200) throw new NotFoundError();
          return value;
        },
      });
    } catch (error) {
      response = errorResponse(error, meta.requestId, app.logger);
    }
    const headers = new Headers(response.headers);
    headers.set(REQUEST_ID_HEADER, meta.requestId);
    app.logger.info(
      {
        requestId: meta.requestId,
        method: request.method,
        path: new URL(request.url).pathname,
        status: response.status,
        durationMs: Math.round(performance.now() - started),
      },
      "request",
    );
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  };
}

/** Cookie session required. Writes also pass the Origin check and a per-user rate limit. */
export function sessionRoute(
  options: { bucket?: RateLimitBucket },
  handle: (args: SessionArgs) => Promise<Response>,
): RouteHandler {
  return publicRoute(async (args) => {
    const write = !SAFE_METHODS.has(args.request.method);
    if (write) assertSameOrigin(args.request, args.app.env);
    const session = await resolveSession(args.app, args.request.headers);
    await enforceLimit(args.app, options.bucket ?? (write ? "mutations" : "reads"), session.user.id);
    return handle({ ...args, session });
  });
}

/**
 * Authenticates, then proves membership of the [orgId] in the URL against the database,
 * then checks the permission. Services check the permission again.
 */
export function orgRoute(
  options: { permission?: Permission; bucket?: RateLimitBucket },
  handle: (args: TenantArgs & SessionArgs) => Promise<Response>,
): RouteHandler {
  return sessionRoute(options, async (args) => {
    const ctx = await resolveOrgContext(args.app, args.session, args.param("orgId"), args.meta, options.permission);
    return handle({ ...args, ctx });
  });
}

function presentedApiKey(headers: Headers): string | null {
  const bearer = /^Bearer\s+(\S+)$/i.exec(headers.get("authorization") ?? "")?.[1];
  return bearer ?? headers.get("x-api-key");
}

/** The key alone decides the workspace. There is no organizationId parameter to get wrong. */
export function apiKeyRoute(
  options: { permission?: Permission },
  handle: (args: TenantArgs) => Promise<Response>,
): RouteHandler {
  return publicRoute(async (args) => {
    let ctx: TenantContext;
    try {
      ctx = await args.app.services.apiKeys.authenticate(presentedApiKey(args.request.headers), args.meta);
    } catch (error) {
      await enforceLimit(args.app, "apiKeyFailure", args.meta.ipAddress ?? "unknown");
      throw error;
    }
    if (ctx.actor.type === "apiKey") await enforceLimit(args.app, "apiKey", ctx.actor.apiKeyId);
    if (options.permission) assertPermission(ctx, options.permission);
    return handle({ ...args, ctx });
  });
}
