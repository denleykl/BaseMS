import { getEnv, type AppEnv } from "@/config/env";
import { createMemoryStore } from "@/db/memory/memory-store";
import type { Store } from "@/db/store.interface";
import type { PrismaClient } from "@/db/prisma/client";
import { createSecretBox } from "@/lib/crypto";
import { createLogger } from "@/lib/logger";
import { createAuthMailer } from "./auth/auth-mailer";
import type { AuthProvider } from "./auth/provider";
import type { ServiceDeps } from "./deps";
import { createWebhookSink, type WebhookSink } from "./dev/webhook-sink";
import { createMemoryRateLimiter, type RateLimiter } from "./http/rate-limit";
import { createEmailNotifier, createSmsNotifier } from "./notifications/adapters";
import { createDevMailbox } from "./notifications/dev-mailbox";
import { seedDemoData } from "./seed/demo";
import { createApiKeyService } from "./services/apiKey.service";
import { createAuditService } from "./services/audit.service";
import { createBillingService } from "./services/billing.service";
import { createEntitlementService } from "./services/entitlement.service";
import { createInvitationService } from "./services/invitation.service";
import { createMembershipService } from "./services/membership.service";
import { createNotificationService } from "./services/notification.service";
import { createOutboxService } from "./services/outbox.service";
import { createRecordService } from "./services/record.service";
import { createWebhookService } from "./services/webhook.service";
import { createWorkspaceService } from "./services/workspace.service";
import { createOutboxDispatcher, type OutboxDispatcher } from "./workers/outboxDispatcher";
import { createWebhookTransport, type WebhookTransport } from "./workers/webhookTransport";

export interface App extends ServiceDeps {
  readonly auth: AuthProvider;
  readonly rateLimiter: RateLimiter;
  readonly dispatcher: OutboxDispatcher;
  readonly webhookSink: WebhookSink;
  readonly services: ReturnType<typeof createServices>;
  close(): Promise<void>;
}

/** Test and worker seams. Production passes nothing. */
export interface AppOverrides {
  env?: AppEnv;
  store?: Store;
  logger?: ServiceDeps["logger"];
  now?: () => Date;
  runInBackground?: (task: () => Promise<void>) => void;
  transport?: WebhookTransport;
  rateLimiter?: RateLimiter;
  seed?: boolean;
}

function createServices(deps: ServiceDeps, dispatcher: OutboxDispatcher) {
  const outbox = createOutboxService(deps, dispatcher);
  return {
    outbox,
    workspaces: createWorkspaceService(deps),
    members: createMembershipService(deps),
    invitations: createInvitationService(deps, outbox),
    entitlements: createEntitlementService(deps),
    billing: createBillingService(deps),
    records: createRecordService(deps),
    notifications: createNotificationService(deps),
    apiKeys: createApiKeyService(deps),
    webhooks: createWebhookService(deps),
    audit: createAuditService(deps),
  };
}

async function openStore(env: AppEnv): Promise<{ store: Store; prisma: PrismaClient | null }> {
  if (env.DATA_DRIVER === "memory") return { store: createMemoryStore(), prisma: null };
  // Loaded on demand, so memory mode never touches Prisma or pg.
  const { createPrismaClient } = await import("@/db/prisma/client");
  const { createPrismaStore } = await import("@/db/prisma/prisma-store");
  const prisma = createPrismaClient(env);
  return { store: createPrismaStore(prisma), prisma };
}

async function openAuth(deps: ServiceDeps, prisma: PrismaClient | null, outbox: ReturnType<typeof createOutboxService>) {
  const mailer = createAuthMailer(deps, outbox);
  if (deps.env.AUTH_MODE === "local-dev") {
    const { createLocalDevAuthProvider } = await import("./auth/local-dev.provider");
    return createLocalDevAuthProvider(deps, mailer);
  }
  if (!prisma) throw new Error("AUTH_MODE=better-auth needs the postgres driver");
  const { createBetterAuthProvider } = await import("./auth/better-auth.provider");
  return createBetterAuthProvider({ env: deps.env, prisma, mailer, runInBackground: deps.runInBackground });
}

/** The composition root. Everything is wired here and nowhere else. */
export async function createApp(overrides: AppOverrides = {}): Promise<App> {
  const env = overrides.env ?? getEnv();
  const logger = overrides.logger ?? createLogger({ level: env.LOG_LEVEL });
  const opened = overrides.store ? { store: overrides.store, prisma: null } : await openStore(env);
  const mailbox = createDevMailbox();
  const schedule = overrides.runInBackground ?? ((task: () => Promise<void>) => void task());

  const deps: ServiceDeps = {
    env,
    logger,
    store: opened.store,
    secretBox: createSecretBox(env.ENCRYPTION_KEY ?? env.AUTH_SECRET),
    email: createEmailNotifier(env, logger, mailbox),
    sms: createSmsNotifier(env, logger, mailbox),
    mailbox,
    now: overrides.now ?? (() => new Date()),
    runInBackground: (label, task) =>
      schedule(async () => {
        try {
          await task();
        } catch (error) {
          logger.error({ err: error, label }, "background task failed");
        }
      }),
  };
  const transport =
    overrides.transport ?? createWebhookTransport({ allowPrivateNetwork: env.WEBHOOK_ALLOW_PRIVATE_NETWORK });
  const dispatcher = createOutboxDispatcher(deps, transport);
  const services = createServices(deps, dispatcher);

  if (overrides.seed ?? (env.DATA_DRIVER === "memory" && env.SEED_DEMO_DATA)) await seedDemoData(deps);
  if (env.isProduction && env.EMAIL_PROVIDER === "console")
    logger.warn("EMAIL_PROVIDER=console: verification, reset, and invite emails will not be delivered");

  return {
    ...deps,
    auth: await openAuth(deps, opened.prisma, services.outbox),
    rateLimiter: overrides.rateLimiter ?? createMemoryRateLimiter({ enabled: env.RATE_LIMIT_ENABLED }),
    dispatcher,
    webhookSink: createWebhookSink(),
    services,
    close: () => opened.store.close(),
  };
}
