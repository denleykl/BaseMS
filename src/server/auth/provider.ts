import type { AppEnv } from "@/config/env";

export interface AuthSession {
  session: { id: string; userId: string; expiresAt: Date; activeOrganizationId: string | null };
  user: { id: string; name: string; email: string; emailVerified: boolean };
}

/**
 * The seam between the app and whoever authenticates users. Both implementations serve
 * the same paths under /api/auth, so the UI and tests do not know which one is running.
 */
export interface AuthProvider {
  readonly mode: AppEnv["AUTH_MODE"];
  getSession(headers: Headers): Promise<AuthSession | null>;
  handle(request: Request): Promise<Response>;
}

/**
 * The only /api/auth paths the app serves. Better Auth's organization endpoints are left
 * out on purpose: they would bypass last-owner protection, quotas, hashed invitations,
 * and the audit log. Tenancy changes go through src/server/services.
 */
export const AUTH_ROUTES = {
  GET: ["/get-session", "/verify-email", "/callback/google"],
  POST: [
    "/sign-up/email",
    "/sign-in/email",
    "/sign-in/social",
    "/sign-out",
    "/send-verification-email",
    "/request-password-reset",
    "/reset-password",
    "/change-password",
  ],
} as const;

export const AUTH_BASE_PATH = "/api/auth";
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;
export const AUTH_TOKEN_TTL_SECONDS = 60 * 60;

export function authPath(request: Request): string {
  return new URL(request.url).pathname.slice(AUTH_BASE_PATH.length);
}
