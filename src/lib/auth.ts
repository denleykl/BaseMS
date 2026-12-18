import { prismaAdapter } from "better-auth/adapters/prisma";
import { betterAuth } from "better-auth";
import { organization } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import type { AppEnv } from "@/config/env";
import type { PrismaClient } from "@/db/prisma/client";
import { newId } from "@/lib/crypto";
import { COOKIE_PREFIX } from "@/lib/session-cookie";
import type { AuthMailer } from "@/server/auth/auth-mailer";
import {
  AUTH_BASE_PATH,
  AUTH_TOKEN_TTL_SECONDS,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  SESSION_TTL_SECONDS,
} from "@/server/auth/provider";
import { PERMISSIONS, ROLE_PERMISSIONS } from "@/server/tenancy/permissions";
import type { MemberRole } from "@/domain/types";

/** Feeds our permission matrix to the organization plugin, so there is still one source of truth. */
const accessControl = createAccessControl({ capability: PERMISSIONS });
const pluginRole = (role: MemberRole) => accessControl.newRole({ capability: [...ROLE_PERMISSIONS[role]] });

export interface AuthDeps {
  env: AppEnv;
  prisma: PrismaClient;
  mailer: AuthMailer;
  runInBackground: (label: string, task: () => Promise<void>) => void;
}

/** Better Auth against PostgreSQL. Built by the container, never at import time. */
export function createBetterAuth({ env, prisma, mailer, runInBackground }: AuthDeps) {
  return betterAuth({
    appName: env.APP_NAME,
    baseURL: env.APP_URL,
    basePath: AUTH_BASE_PATH,
    secret: env.AUTH_SECRET,
    trustedOrigins: [new URL(env.APP_URL).origin, ...env.TRUSTED_ORIGINS],
    database: prismaAdapter(prisma, { provider: "postgresql", transaction: true }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: env.REQUIRE_EMAIL_VERIFICATION,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      resetPasswordTokenExpiresIn: AUTH_TOKEN_TTL_SECONDS,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token }) => mailer.passwordReset(user.email, token),
      onExistingUserSignUp: async ({ user }) => mailer.accountExists(user.email),
    },
    emailVerification: {
      sendOnSignUp: env.REQUIRE_EMAIL_VERIFICATION,
      autoSignInAfterVerification: true,
      expiresIn: AUTH_TOKEN_TTL_SECONDS,
      sendVerificationEmail: async ({ user, url, token }) =>
        mailer.verification(user.email, token, new URL(url).searchParams.get("callbackURL")),
    },
    ...(env.googleOAuth
      ? { socialProviders: { google: { ...env.googleOAuth, prompt: "select_account" as const } } }
      : {}),
    session: { expiresIn: SESSION_TTL_SECONDS, updateAge: 60 * 60 * 24 },
    verification: { storeIdentifier: "hashed" },
    // Our own limiter runs in front of every auth route, in both modes.
    rateLimit: { enabled: false },
    onAPIError: { errorURL: `${env.APP_URL.replace(/\/$/, "")}/sign-in` },
    telemetry: { enabled: false },
    advanced: {
      cookiePrefix: COOKIE_PREFIX,
      useSecureCookies: env.APP_URL.startsWith("https:"),
      database: { joins: true, generateId: () => newId() },
      backgroundTasks: {
        handler: (promise: Promise<unknown>) =>
          runInBackground("better-auth", async () => {
            await promise;
          }),
      },
    },
    plugins: [
      organization({
        ac: accessControl,
        roles: {
          OWNER: pluginRole("OWNER"),
          ADMIN: pluginRole("ADMIN"),
          MEMBER: pluginRole("MEMBER"),
          VIEWER: pluginRole("VIEWER"),
        },
        creatorRole: "OWNER",
        allowUserToCreateOrganization: false,
        disableOrganizationDeletion: true,
        schema: {
          member: { modelName: "organizationMember" },
          invitation: { modelName: "invitation", fields: { inviterId: "invitedById" } },
        },
      }),
    ],
  });
}
