import { NextResponse, type NextRequest } from "next/server";
import { randomToken } from "@/lib/crypto";
import { SECURE_SESSION_COOKIE, SESSION_COOKIE } from "@/lib/session-cookie";
import { REQUEST_ID_HEADER, requestId } from "./request";

export interface ProxyOptions {
  isProduction: boolean;
  devConsoleEnabled: boolean;
  /** Upgrade subresources only when the site itself is served over https. */
  https: boolean;
}

const isUnder = (path: string, base: string) => path === base || path.startsWith(`${base}/`);

function contentSecurityPolicy(nonce: string, options: ProxyOptions): string {
  return [
    "default-src 'self'",
    // React needs eval for dev-only error overlays; production never allows it.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${options.isProduction ? "" : " 'unsafe-eval'"}`,
    // Workspace brand colours are inline custom properties.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    `connect-src 'self'${options.isProduction ? "" : " ws: wss:"}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(options.https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

/**
 * Fast UX redirects, the /dev gate, request ids, and CSP. This is not authorization: it
 * only sees that a cookie exists. Pages and routes verify the session and membership.
 */
export function handleProxy(request: NextRequest, options: ProxyOptions): NextResponse {
  const { pathname, search } = request.nextUrl;
  const id = requestId(request.headers);

  const devPath = isUnder(pathname, "/dev") || isUnder(pathname, "/api/dev");
  if (devPath && (options.isProduction || !options.devConsoleEnabled))
    return new NextResponse("Not found", { status: 404, headers: { [REQUEST_ID_HEADER]: id } });

  const hasCookie = request.cookies.has(SESSION_COOKIE) || request.cookies.has(SECURE_SESSION_COOKIE);
  if (!hasCookie && (isUnder(pathname, "/app") || isUnder(pathname, "/onboarding"))) {
    const target = request.nextUrl.clone();
    target.pathname = "/sign-in";
    target.search = "";
    target.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(target, { status: 307, headers: { [REQUEST_ID_HEADER]: id } });
  }

  const headers = new Headers(request.headers);
  headers.set(REQUEST_ID_HEADER, id);
  if (isUnder(pathname, "/api")) {
    const response = NextResponse.next({ request: { headers } });
    response.headers.set(REQUEST_ID_HEADER, id);
    return response;
  }
  const nonce = randomToken(16);
  const policy = contentSecurityPolicy(nonce, options);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", policy);
  headers.set("x-pathname", pathname);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  response.headers.set(REQUEST_ID_HEADER, id);
  return response;
}
