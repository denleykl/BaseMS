import { hashPassword, verifyPassword } from "better-auth/crypto";
import { z } from "zod";
import { isUniqueConstraintError } from "@/db/store.interface";
import type { User } from "@/domain/types";
import { randomToken, sha256Hex } from "@/lib/crypto";
import { AppError, ForbiddenError, NotFoundError, UnauthenticatedError, ValidationError } from "@/lib/errors";
import { readCookie, sessionCookieName } from "@/lib/session-cookie";
import type { ServiceDeps } from "../deps";
import { emailSchema } from "../services/invitation.service";
import type { AuthMailer } from "./auth-mailer";
import {
  AUTH_TOKEN_TTL_SECONDS,
  authPath,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  SESSION_TTL_SECONDS,
  type AuthProvider,
  type AuthSession,
} from "./provider";

const password = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters.`)
  .max(PASSWORD_MAX_LENGTH);
const signUpSchema = z.object({
  name: z.string().trim().min(1, "Enter your name.").max(80),
  email: emailSchema,
  password,
  callbackURL: z.string().optional(),
});
const signInSchema = z.object({ email: emailSchema, password: z.string().min(1).max(PASSWORD_MAX_LENGTH) });
const emailOnlySchema = z.object({ email: emailSchema, callbackURL: z.string().optional() });
const resetSchema = z.object({ token: z.string().min(1).max(200), newPassword: password });
const changeSchema = z.object({ currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH), newPassword: password });

const VERIFY = "email-verification";
const RESET = "password-reset";
const DAY_MS = 86_400_000;

const publicUser = (user: User) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  emailVerified: user.emailVerified,
});

/**
 * A complete password auth implementation for offline work: scrypt hashes (the same format
 * Better Auth writes, so seeded users work in both modes), hashed single-use tokens, and
 * hashed session tokens. Refuses to exist in production.
 */
export function createLocalDevAuthProvider(deps: ServiceDeps, mailer: AuthMailer): AuthProvider {
  const { env, store, now } = deps;
  if (env.isProduction) throw new Error("AUTH_MODE=local-dev must never run in production");

  const secure = env.APP_URL.startsWith("https:");
  const cookieName = sessionCookieName(secure);
  const cookie = (value: string, maxAge: number) =>
    `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
  // Compared against when the email is unknown, so both paths cost one scrypt.
  const decoyHash = hashPassword(randomToken());

  async function body<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
    const raw: unknown = await request.json().catch(() => {
      throw new ValidationError("The body is not valid JSON.");
    });
    const result = schema.safeParse(raw);
    if (result.success) return result.data;
    throw new ValidationError(
      result.error.issues[0]?.message ?? "Check the highlighted fields.",
      result.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    );
  }

  async function issueToken(kind: string, userId: string): Promise<string> {
    const token = randomToken();
    await store.verifications.deleteByIdentifierAndValue(kind, userId);
    await store.verifications.create({
      identifier: `${kind}:${sha256Hex(token)}`,
      value: userId,
      expiresAt: new Date(now().getTime() + AUTH_TOKEN_TTL_SECONDS * 1000),
    });
    return token;
  }

  async function startSession(user: User, request: Request): Promise<string> {
    const token = randomToken();
    const memberships = await store.members.listForUser(user.id);
    await store.sessions.create({
      userId: user.id,
      token: sha256Hex(token),
      expiresAt: new Date(now().getTime() + SESSION_TTL_SECONDS * 1000),
      ipAddress: request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ?? null,
      userAgent: request.headers.get("user-agent")?.slice(0, 300) ?? null,
      activeOrganizationId: memberships[0]?.organizationId ?? null,
    });
    return cookie(token, SESSION_TTL_SECONDS);
  }

  async function getSession(headers: Headers): Promise<AuthSession | null> {
    const token = readCookie(headers, cookieName);
    if (!token) return null;
    const session = await store.sessions.findByToken(sha256Hex(token));
    if (!session || session.expiresAt <= now()) return null;
    const user = await store.users.findById(session.userId);
    if (!user) return null;
    const fullTerm = now().getTime() + SESSION_TTL_SECONDS * 1000;
    if (fullTerm - session.expiresAt.getTime() > DAY_MS) await store.sessions.extend(session.id, new Date(fullTerm));
    return {
      session: {
        id: session.id,
        userId: session.userId,
        expiresAt: session.expiresAt,
        activeOrganizationId: session.activeOrganizationId,
      },
      user: publicUser(user),
    };
  }

  async function requireCurrent(request: Request): Promise<AuthSession> {
    const session = await getSession(request.headers);
    if (!session) throw new UnauthenticatedError();
    return session;
  }

  const routes: Record<string, (request: Request) => Promise<Response>> = {
    "POST /sign-up/email": async (request) => {
      const input = await body(request, signUpSchema);
      const passwordHash = await hashPassword(input.password);
      const existing = await store.users.findByEmail(input.email);
      let created: User | null = null;
      if (!existing) {
        try {
          created = await store.transaction(async (tx) => {
            const user = await tx.users.create({
              name: input.name,
              email: input.email,
              emailVerified: false,
              image: null,
            });
            await tx.accounts.create({
              userId: user.id,
              accountId: user.id,
              providerId: "credential",
              password: passwordHash,
            });
            return user;
          });
        } catch (error) {
          if (!isUniqueConstraintError(error)) throw error;
        }
      }
      if (!env.REQUIRE_EMAIL_VERIFICATION) {
        if (!created) throw new AppError(422, "USER_ALREADY_EXISTS", "An account with this email already exists.");
        return Response.json({ user: publicUser(created) }, { headers: { "Set-Cookie": await startSession(created, request) } });
      }
      // Same answer either way, so sign-up does not reveal who has an account.
      if (created) await mailer.verification(created.email, await issueToken(VERIFY, created.id), input.callbackURL ?? null);
      else await mailer.accountExists(input.email);
      return Response.json({ user: { name: input.name, email: input.email, emailVerified: false } });
    },

    "POST /sign-in/email": async (request) => {
      const input = await body(request, signInSchema);
      const user = await store.users.findByEmail(input.email);
      const account = user ? await store.accounts.findCredential(user.id) : null;
      const matches = await verifyPassword({ hash: account?.password ?? (await decoyHash), password: input.password });
      if (!user || !account?.password || !matches)
        throw new UnauthenticatedError("The email or password is incorrect.", "INVALID_EMAIL_OR_PASSWORD");
      if (env.REQUIRE_EMAIL_VERIFICATION && !user.emailVerified)
        throw new ForbiddenError("Verify your email before signing in.", "EMAIL_NOT_VERIFIED");
      return Response.json({ user: publicUser(user) }, { headers: { "Set-Cookie": await startSession(user, request) } });
    },

    "POST /sign-in/social": async () => {
      throw new NotFoundError("Google sign-in");
    },

    "POST /sign-out": async (request) => {
      const session = await getSession(request.headers);
      if (session) await store.sessions.deleteForUser(session.user.id, session.session.id);
      return Response.json({ success: true }, { headers: { "Set-Cookie": cookie("", 0) } });
    },

    "POST /send-verification-email": async (request) => {
      const input = await body(request, emailOnlySchema);
      const user = await store.users.findByEmail(input.email);
      if (user && !user.emailVerified)
        await mailer.verification(user.email, await issueToken(VERIFY, user.id), input.callbackURL ?? null);
      return Response.json({ status: true });
    },

    "GET /verify-email": async (request) => {
      const token = new URL(request.url).searchParams.get("token") ?? "";
      const row = await store.verifications.consume(`${VERIFY}:${sha256Hex(token)}`, now());
      const user = row ? await store.users.update(row.value, { emailVerified: true }) : null;
      if (!user) throw new AppError(400, "INVALID_TOKEN", "This verification link is invalid or has expired.");
      return Response.json({ status: true }, { headers: { "Set-Cookie": await startSession(user, request) } });
    },

    "POST /request-password-reset": async (request) => {
      const input = await body(request, emailOnlySchema);
      const user = await store.users.findByEmail(input.email);
      if (user) await mailer.passwordReset(user.email, await issueToken(RESET, user.id));
      return Response.json({ status: true });
    },

    "POST /reset-password": async (request) => {
      const input = await body(request, resetSchema);
      const passwordHash = await hashPassword(input.newPassword);
      await store.transaction(async (tx) => {
        const row = await tx.verifications.consume(`${RESET}:${sha256Hex(input.token)}`, now());
        if (!row) throw new AppError(400, "INVALID_TOKEN", "This reset link is invalid or has expired.");
        if (!(await tx.accounts.setPassword(row.value, passwordHash)))
          await tx.accounts.create({
            userId: row.value,
            accountId: row.value,
            providerId: "credential",
            password: passwordHash,
          });
        await tx.sessions.deleteOthersForUser(row.value, null);
      });
      return Response.json({ status: true });
    },

    "POST /change-password": async (request) => {
      const current = await requireCurrent(request);
      const input = await body(request, changeSchema);
      const account = await store.accounts.findCredential(current.user.id);
      if (!account?.password || !(await verifyPassword({ hash: account.password, password: input.currentPassword })))
        throw new AppError(400, "INVALID_PASSWORD", "The current password is incorrect.");
      await store.accounts.setPassword(current.user.id, await hashPassword(input.newPassword));
      return Response.json({ status: true });
    },

    "GET /get-session": async (request) => Response.json(await getSession(request.headers)),
  };

  return {
    mode: "local-dev",
    getSession,
    handle: async (request) => {
      const route = routes[`${request.method} ${authPath(request)}`];
      if (!route) throw new NotFoundError("Auth route");
      return route(request);
    },
  };
}
