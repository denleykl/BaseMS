import { Writable } from "node:stream";
import { afterEach, beforeEach } from "vitest";
import { parseEnv, type EnvSource } from "@/config/env";
import type { ApiKeyScope, MemberRole, PlanTier } from "@/domain/types";
import { randomToken, sha256Hex } from "@/lib/crypto";
import { createLogger } from "@/lib/logger";
import { SESSION_COOKIE } from "@/lib/session-cookie";
import { setApp } from "@/server/app";
import { createApp, type App } from "@/server/container";
import { createMemoryRateLimiter } from "@/server/http/rate-limit";
import { resolveOrgContext } from "@/server/tenancy/access";
import type { TenantContext } from "@/server/tenancy/context";
import type { WebhookTransport } from "@/server/workers/webhookTransport";
import { api } from "./http";

export interface Person {
  userId: string;
  email: string;
  name: string;
  cookie: string;
  sessionToken: string;
  memberId: string;
}

export interface Team {
  organizationId: string;
  slug: string;
  people: Record<MemberRole, Person>;
}

export interface SentWebhook {
  url: string;
  body: string;
  headers: Record<string, string>;
}

export interface World {
  app: App;
  logs: () => string;
  sent: SentWebhook[];
  /** Status the fake receiver answers with, or an error to throw. */
  receiver: { respond: () => number | Error };
  clock: { now: Date; advance: (ms: number) => void };
  drain: () => Promise<void>;
  createPerson: (email: string, name?: string) => Promise<Omit<Person, "memberId">>;
  createTeam: (slug: string, plan?: PlanTier) => Promise<Team>;
  addMember: (team: Team, role: MemberRole, email: string) => Promise<Person>;
  contextFor: (team: Team, role: MemberRole) => Promise<TenantContext>;
  createApiKey: (team: Team, scopes: ApiKeyScope[], expiresInDays?: number) => Promise<{ id: string; secret: string }>;
  createRecord: (team: Team, code: string, extra?: object) => Promise<string>;
}

const usesPostgres = process.env.TEST_DRIVER === "postgres";
const databaseUrl = process.env.TEST_DATABASE_URL;

export async function createWorld(envOverrides: EnvSource = {}): Promise<World> {
  if (usesPostgres && !databaseUrl) throw new Error("Set TEST_DATABASE_URL to run the PostgreSQL suite");
  const env = parseEnv({
    NODE_ENV: "test",
    LOG_LEVEL: "debug",
    SEED_DEMO_DATA: "false",
    ...(usesPostgres ? { DATA_DRIVER: "postgres", DATABASE_URL: databaseUrl, AUTH_MODE: "local-dev" } : {}),
    ...envOverrides,
  });
  let output = "";
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      output += chunk.toString();
      done();
    },
  });
  const clock = {
    now: new Date(),
    advance(ms: number) {
      clock.now = new Date(clock.now.getTime() + ms);
    },
  };
  const sent: SentWebhook[] = [];
  const receiver: World["receiver"] = { respond: () => 200 };
  const transport: WebhookTransport = {
    post: async ({ url, body, headers }) => {
      sent.push({ url, body, headers });
      const answer = receiver.respond();
      if (answer instanceof Error) throw answer;
      return { status: answer };
    },
  };
  const background: Array<Promise<void>> = [];
  const app = await createApp({
    env,
    logger: createLogger({ level: env.LOG_LEVEL }, stream),
    now: () => clock.now,
    runInBackground: (task) => void background.push(task()),
    transport,
    rateLimiter: createMemoryRateLimiter({ enabled: true, now: () => clock.now.getTime() }),
  });
  if (usesPostgres) await truncate();
  setApp(app);

  const createPerson: World["createPerson"] = async (email, name = email.split("@")[0] ?? "Person") => {
    const user = await app.store.users.create({ email, name, emailVerified: true, image: null });
    const token = randomToken();
    await app.store.sessions.create({
      userId: user.id,
      token: sha256Hex(token),
      expiresAt: new Date(clock.now.getTime() + 365 * 86_400_000),
      ipAddress: null,
      userAgent: "vitest",
      activeOrganizationId: null,
    });
    return { userId: user.id, email, name, sessionToken: token, cookie: `${SESSION_COOKIE}=${token}` };
  };
  const addMember: World["addMember"] = async (team, role, email) => {
    const person = await createPerson(email);
    const member = await app.store.members.create({ organizationId: team.organizationId, userId: person.userId, role });
    return { ...person, memberId: member.id };
  };

  const world: World = {
    app,
    logs: () => output,
    sent,
    receiver,
    clock,
    drain: async () => {
      while (background.length > 0) await background.shift();
    },
    createPerson,
    addMember,
    createTeam: async (slug, plan = "PRO") => {
      const owner = await createPerson(`owner@${slug}.test`);
      const created = await api("POST", "/api/workspaces", { cookie: owner.cookie, body: { name: slug, slug } });
      if (created.status !== 201) throw new Error(`Could not create ${slug}: ${created.text}`);
      const organizationId = String(created.body.id);
      const ownerMember = await app.store.members.findByUser(organizationId, owner.userId);
      if (!ownerMember) throw new Error("Owner membership missing");
      if (plan !== "FREE") await app.store.subscriptions.update(organizationId, { planTier: plan });
      const team = { organizationId, slug, people: { OWNER: { ...owner, memberId: ownerMember.id } } } as Team;
      for (const role of ["ADMIN", "MEMBER", "VIEWER"] as const)
        team.people[role] = await addMember(team, role, `${role.toLowerCase()}@${slug}.test`);
      return team;
    },
    contextFor: async (team, role) => {
      const person = team.people[role];
      const session = await app.auth.getSession(new Headers({ cookie: person.cookie }));
      if (!session) throw new Error("No session");
      return resolveOrgContext(app, session, team.organizationId, { requestId: "req_test0000", ipAddress: null });
    },
    createApiKey: async (team, scopes, expiresInDays) => {
      const ctx = await world.contextFor(team, "OWNER");
      const { apiKey, secret } = await app.services.apiKeys.create(ctx, {
        name: "Test key",
        scopes,
        expiresInDays: expiresInDays ?? null,
      });
      return { id: apiKey.id, secret };
    },
    createRecord: async (team, code, extra = {}) => {
      const response = await api("POST", `/api/workspaces/${team.organizationId}/records`, {
        cookie: team.people.OWNER.cookie,
        body: { code, title: `Record ${code}`, ...extra },
      });
      if (response.status !== 201) throw new Error(response.text);
      return String(response.body.id);
    },
  };
  return world;
}

async function truncate(): Promise<void> {
  const { Client } = await import("pg");
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  await client.query(`TRUNCATE "User", "Organization", "Verification", "IdempotencyRecord", "OutboxEvent" CASCADE`);
  await client.end();
}

/** A fresh, isolated app for every test. */
export function useWorld(envOverrides: EnvSource = {}): { readonly current: World } {
  const holder: { current: World } = { current: undefined as unknown as World };
  beforeEach(async () => {
    holder.current = await createWorld(envOverrides);
  });
  afterEach(async () => {
    await holder.current.drain();
    setApp(null);
    await holder.current.app.close();
  });
  return holder;
}
