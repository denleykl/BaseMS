import { describe, expect, it } from "vitest";
import { EnvValidationError, parseEnv } from "@/config/env";
import { createMemoryStore } from "@/db/memory/memory-store";
import { createApp } from "@/server/container";

const production = {
  NODE_ENV: "production",
  APP_URL: "https://app.example.com",
  DATABASE_URL: "postgresql://app:pw@db:5432/app",
  AUTH_SECRET: "k9v2Qm7xR4tL8wZ1cN5bH3jF6gD0sA2p",
};

describe("environment guardrails", () => {
  it("boots offline with no variables at all", () => {
    const env = parseEnv({});
    expect(env).toMatchObject({
      DATA_DRIVER: "memory",
      AUTH_MODE: "local-dev",
      DEV_CONSOLE_ENABLED: true,
      DEFAULT_TIMEZONE: "Africa/Nairobi",
      DEFAULT_CURRENCY: "KES",
      googleOAuth: undefined,
    });
  });

  it("defaults to the safe drivers in production", () => {
    expect(parseEnv(production)).toMatchObject({
      DATA_DRIVER: "postgres",
      AUTH_MODE: "better-auth",
      DEV_CONSOLE_ENABLED: false,
      BILLING_MANUAL_PLAN_CHANGES: false,
      WEBHOOK_ALLOW_PRIVATE_NETWORK: false,
      SEED_DEMO_DATA: false,
    });
  });

  it.each([
    ["AUTH_MODE", { AUTH_MODE: "local-dev" }],
    ["DATA_DRIVER", { DATA_DRIVER: "memory" }],
    ["DEV_CONSOLE_ENABLED", { DEV_CONSOLE_ENABLED: "true" }],
    ["AUTH_SECRET", { AUTH_SECRET: "too-short" }],
    ["AUTH_SECRET", { AUTH_SECRET: undefined }],
    ["DATABASE_URL", { DATABASE_URL: undefined }],
    ["RATE_LIMIT_ENABLED", { RATE_LIMIT_ENABLED: "false" }],
    ["BILLING_WEBHOOK_SECRETS", { BILLING_WEBHOOK_SECRETS: "mpesa-daraja-kit:short" }],
  ])("rejects an unsafe %s in production", (name, override) => {
    expect(() => parseEnv({ ...production, ...override })).toThrow(EnvValidationError);
    expect(() => parseEnv({ ...production, ...override })).toThrow(new RegExp(name));
  });

  it("reports every problem at once", () => {
    try {
      parseEnv({ ...production, AUTH_MODE: "local-dev", DATA_DRIVER: "memory", DEV_CONSOLE_ENABLED: "true" });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(EnvValidationError);
      expect((error as EnvValidationError).issues.length).toBeGreaterThanOrEqual(3);
    }
  });

  it("enables Google only when both halves are present", () => {
    expect(() => parseEnv({ GOOGLE_CLIENT_ID: "id" })).toThrow(/GOOGLE_CLIENT_ID/);
    expect(parseEnv({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" }).googleOAuth).toEqual({
      clientId: "id",
      clientSecret: "secret",
    });
  });

  it("refuses to construct local-dev auth in production even if validation were bypassed", async () => {
    const env = { ...parseEnv({}), isProduction: true };
    await expect(createApp({ env, store: createMemoryStore(), seed: false })).rejects.toThrow(
      /local-dev must never run in production/,
    );
  });
});
