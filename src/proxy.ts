import type { NextRequest, NextResponse } from "next/server";
import { getEnv } from "@/config/env";
import { handleProxy } from "@/server/http/proxy-logic";

/** Next.js 16 renamed middleware to proxy. It always runs on the Node.js runtime. */
export function proxy(request: NextRequest): NextResponse {
  const env = getEnv();
  return handleProxy(request, {
    isProduction: env.isProduction,
    devConsoleEnabled: env.DEV_CONSOLE_ENABLED,
    https: env.APP_URL.startsWith("https:"),
  });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"],
};
