import { safeNextPath } from "@/lib/safe-path";
import type { ServiceDeps } from "../deps";
import { emailTemplates, type EmailContent } from "../notifications/templates";
import { enqueueEmail, type OutboxService } from "../services/outbox.service";

export interface AuthMailer {
  verification(email: string, token: string, next: string | null): Promise<void>;
  passwordReset(email: string, token: string): Promise<void>;
  accountExists(email: string): Promise<void>;
}

/** Links point at our own pages, which then call /api/auth, so mail scanners cannot burn a token. */
export function createAuthMailer(deps: ServiceDeps, outbox: OutboxService): AuthMailer {
  const { env, store } = deps;
  const link = (path: string, params: Record<string, string>) => {
    const url = new URL(path, env.APP_URL);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return url.toString();
  };
  const send = async (to: string, eventType: string, content: EmailContent) => {
    outbox.dispatchSoon([await enqueueEmail(deps, store, { organizationId: null, to, eventType, content })]);
  };
  return {
    verification: (email, token, next) =>
      send(
        email,
        "auth.verify_email",
        emailTemplates.verifyEmail(env.APP_NAME, link("/verify-email", { token, next: safeNextPath(next) })),
      ),
    passwordReset: (email, token) =>
      send(email, "auth.reset_password", emailTemplates.resetPassword(env.APP_NAME, link("/reset-password", { token }))),
    accountExists: (email) =>
      send(email, "auth.account_exists", emailTemplates.accountExists(env.APP_NAME, link("/sign-in", {}))),
  };
}
