/**
 * The only file allowed to read process.env (enforced by ESLint).
 * `parseEnv` is pure so tests can prove the production guardrails; `getEnv` caches.
 */
import { z } from "zod";

const DEV_AUTH_SECRET = "dev-only-secret-never-use-in-production-0000";

const DEV_BILLING_SECRETS = "mpesa-daraja-kit:dev-billing-webhook-secret";

/** "a:secret,b:secret" -> Map. Malformed entries are dropped here and reported by validation. */
function parseSecretPairs(value: string): ReadonlyMap<string, string> {
  return new Map(
    value
      .split(",")
      .map((pair) => pair.trim().split(/:(.*)/s))
      .flatMap(([provider, secret]) =>
        provider && secret && /^[a-z0-9-]{2,40}$/.test(provider) ? [[provider, secret] as const] : [],
      ),
  );
}

const booleanFlag = z
  .enum(["true", "false", "1", "0"], { error: "must be true or false" })
  .transform((value) => value === "true" || value === "1");

const optionalText = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value === "" ? undefined : value));

const httpUrl = z.url({ protocol: /^https?$/, error: "must be an absolute http(s) URL" });

const csvList = z
  .string()
  .default("")
  .transform((value) =>
    value
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  );

const rawEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_NAME: z.string().trim().min(1).default("SaaS Base"),
  APP_URL: httpUrl.default("http://localhost:3000"),
  TRUSTED_ORIGINS: csvList.pipe(z.array(httpUrl)),
  TRUSTED_PROXY_COUNT: z.coerce.number().int().min(0).max(10).default(1),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),

  DATA_DRIVER: z.enum(["memory", "postgres"]).optional(),
  DATABASE_URL: optionalText,
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  SEED_DEMO_DATA: booleanFlag.optional(),

  AUTH_MODE: z.enum(["local-dev", "better-auth"]).optional(),
  AUTH_SECRET: optionalText,
  ENCRYPTION_KEY: optionalText,
  REQUIRE_EMAIL_VERIFICATION: booleanFlag.default(true),
  GOOGLE_CLIENT_ID: optionalText,
  GOOGLE_CLIENT_SECRET: optionalText,

  DEV_CONSOLE_ENABLED: booleanFlag.optional(),

  DEFAULT_TIMEZONE: z.string().default("Africa/Nairobi"),
  DEFAULT_CURRENCY: z.string().regex(/^[A-Z]{3}$/).default("KES"),
  INVITATION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(72),
  IDEMPOTENCY_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(24),

  /** provider:secret pairs, comma separated. One secret per sender. */
  BILLING_WEBHOOK_SECRETS: optionalText,
  BILLING_MANUAL_PLAN_CHANGES: booleanFlag.optional(),
  WEBHOOK_REPLAY_WINDOW_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
  WEBHOOK_ALLOW_PRIVATE_NETWORK: booleanFlag.optional(),
  WEBHOOK_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(10_000),

  OUTBOX_INLINE_NOTIFICATIONS: booleanFlag.default(true),
  OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(6),
  OUTBOX_POLL_MS: z.coerce.number().int().min(250).max(60_000).default(5_000),

  EMAIL_PROVIDER: z.enum(["console", "resend"]).default("console"),
  EMAIL_FROM: z.string().default("SaaS Base <no-reply@example.com>"),
  RESEND_API_KEY: optionalText,
  SMS_PROVIDER: z.enum(["console", "africastalking"]).default("console"),
  AFRICASTALKING_USERNAME: optionalText,
  AFRICASTALKING_API_KEY: optionalText,
  AFRICASTALKING_SENDER_ID: optionalText,

  RATE_LIMIT_ENABLED: booleanFlag.default(true),
});

const envSchema = rawEnvSchema
  .transform((raw) => {
    const isProduction = raw.NODE_ENV === "production";
    return {
      ...raw,
      isProduction,
      DATA_DRIVER: raw.DATA_DRIVER ?? (isProduction ? "postgres" : "memory"),
      AUTH_MODE: raw.AUTH_MODE ?? (isProduction ? "better-auth" : "local-dev"),
      AUTH_SECRET: raw.AUTH_SECRET ?? (isProduction ? "" : DEV_AUTH_SECRET),
      DEV_CONSOLE_ENABLED: raw.DEV_CONSOLE_ENABLED ?? !isProduction,
      SEED_DEMO_DATA: raw.SEED_DEMO_DATA ?? !isProduction,
      BILLING_MANUAL_PLAN_CHANGES: raw.BILLING_MANUAL_PLAN_CHANGES ?? !isProduction,
      WEBHOOK_ALLOW_PRIVATE_NETWORK: raw.WEBHOOK_ALLOW_PRIVATE_NETWORK ?? !isProduction,
      billingWebhookSecrets: parseSecretPairs(
        raw.BILLING_WEBHOOK_SECRETS ?? (isProduction ? "" : DEV_BILLING_SECRETS),
      ),
      googleOAuth:
        raw.GOOGLE_CLIENT_ID && raw.GOOGLE_CLIENT_SECRET
          ? { clientId: raw.GOOGLE_CLIENT_ID, clientSecret: raw.GOOGLE_CLIENT_SECRET }
          : undefined,
    };
  })
  .superRefine((env, ctx) => {
    const reject = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });

    if (env.isProduction) {
      if (env.AUTH_MODE === "local-dev")
        reject("AUTH_MODE", "local-dev auth is forbidden in production; use better-auth");
      if (env.DATA_DRIVER === "memory")
        reject("DATA_DRIVER", "the memory driver is forbidden in production; use postgres");
      if (env.DEV_CONSOLE_ENABLED)
        reject("DEV_CONSOLE_ENABLED", "the /dev workbench must be disabled in production");
      if (env.AUTH_SECRET.length < 32 || env.AUTH_SECRET === DEV_AUTH_SECRET)
        reject("AUTH_SECRET", "must be a unique secret of at least 32 characters in production");
      for (const [provider, secret] of env.billingWebhookSecrets)
        if (secret.length < 32)
          reject("BILLING_WEBHOOK_SECRETS", `the ${provider} secret must be at least 32 characters in production`);
      if (!env.RATE_LIMIT_ENABLED)
        reject("RATE_LIMIT_ENABLED", "rate limiting cannot be disabled in production");
    }
    if (env.DATA_DRIVER === "postgres" && !env.DATABASE_URL)
      reject("DATABASE_URL", "is required when DATA_DRIVER=postgres");
    if (env.AUTH_MODE === "better-auth" && env.DATA_DRIVER !== "postgres")
      reject("AUTH_MODE", "better-auth requires DATA_DRIVER=postgres; use local-dev offline");
    const pairCount = (env.BILLING_WEBHOOK_SECRETS ?? "").split(",").filter((pair) => pair.trim()).length;
    if (pairCount > 0 && pairCount !== env.billingWebhookSecrets.size)
      reject("BILLING_WEBHOOK_SECRETS", "must be comma-separated provider:secret pairs");
    if (env.ENCRYPTION_KEY !== undefined && env.ENCRYPTION_KEY.length < 32)
      reject("ENCRYPTION_KEY", "must be at least 32 characters when set");
    if (Boolean(env.GOOGLE_CLIENT_ID) !== Boolean(env.GOOGLE_CLIENT_SECRET))
      reject("GOOGLE_CLIENT_ID", "set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither");
    if (env.EMAIL_PROVIDER === "resend" && !env.RESEND_API_KEY)
      reject("RESEND_API_KEY", "is required when EMAIL_PROVIDER=resend");
    if (
      env.SMS_PROVIDER === "africastalking" &&
      !(env.AFRICASTALKING_USERNAME && env.AFRICASTALKING_API_KEY)
    )
      reject("AFRICASTALKING_API_KEY", "username and API key are required for africastalking");
  });

export type AppEnv = z.output<typeof envSchema>;
export type EnvSource = Record<string, string | undefined>;

export class EnvValidationError extends Error {
  readonly issues: readonly string[];
  constructor(issues: readonly string[]) {
    super(`Invalid environment configuration:\n${issues.map((i) => `  - ${i}`).join("\n")}`);
    this.name = "EnvValidationError";
    this.issues = issues;
  }
}

export function parseEnv(source: EnvSource): AppEnv {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;
  throw new EnvValidationError(
    result.error.issues.map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`),
  );
}

let cached: AppEnv | undefined;

export function getEnv(): AppEnv {
  cached ??= parseEnv(process.env);
  return cached;
}

/** Used by prisma.config.ts. Migrations should bypass the pooler, so DIRECT_URL wins. */
export function readMigrationDatabaseUrl(): string {
  return (
    process.env.DIRECT_URL ||
    process.env.DATABASE_URL ||
    "postgresql://postgres:postgres@localhost:5432/web_saas_base"
  );
}

/** Used by next.config.ts, which runs before any configuration is validated. */
export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === "production";
}

export function isStandaloneBuild(): boolean {
  return process.env.BUILD_STANDALONE === "true";
}
