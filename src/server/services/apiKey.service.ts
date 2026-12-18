import { z } from "zod";
import { API_KEY_SCOPES, type ApiKey } from "@/domain/types";
import { randomToken, sha256Hex } from "@/lib/crypto";
import { ConflictError, FeatureDisabledError, NotFoundError, UnauthenticatedError } from "@/lib/errors";
import type { ServiceDeps } from "../deps";
import { assertEntitlement, loadEntitlements } from "../entitlements/entitlements";
import { actorUserId, assertPermission, createVerifiedContext, type RequestMeta, type TenantContext } from "../tenancy/context";
import { appendAudit } from "./audit.service";

export const createApiKeySchema = z
  .object({
    name: z.string().trim().min(2, "Use at least 2 characters.").max(60),
    scopes: z
      .array(z.enum(API_KEY_SCOPES))
      .min(1, "Choose at least one scope.")
      .transform((scopes) => [...new Set(scopes)]),
    expiresInDays: z.number().int().min(1).max(3_650).nullable().default(null),
  })
  .strict();

export interface ApiKeyView {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  status: "active" | "expired" | "revoked";
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

const KEY_PATTERN = /^sk_(?:live|test)_[A-Za-z0-9_-]{43}$/;
const TOUCH_INTERVAL_MS = 60_000;

export function createApiKeyService(deps: ServiceDeps) {
  const { store, env, now } = deps;

  const view = (key: ApiKey): ApiKeyView => ({
    id: key.id,
    name: key.name,
    keyPrefix: key.keyPrefix,
    scopes: key.scopes,
    status: key.revokedAt ? "revoked" : key.expiresAt && key.expiresAt <= now() ? "expired" : "active",
    expiresAt: key.expiresAt,
    lastUsedAt: key.lastUsedAt,
    revokedAt: key.revokedAt,
    createdAt: key.createdAt,
  });

  return {
    async list(ctx: TenantContext): Promise<ApiKeyView[]> {
      assertPermission(ctx, "apikeys:read");
      return (await store.apiKeys.list(ctx.organizationId)).map(view);
    },

    /** `secret` exists only in this return value. The database keeps its SHA-256 and a short prefix. */
    async create(
      ctx: TenantContext,
      input: z.output<typeof createApiKeySchema>,
    ): Promise<{ apiKey: ApiKeyView; secret: string }> {
      assertPermission(ctx, "apikeys:manage");
      const secret = `sk_${env.isProduction ? "live" : "test"}_${randomToken(32)}`;
      const key = await store.transaction(async (tx) => {
        await tx.organizations.lockForUpdate(ctx.organizationId);
        await assertEntitlement(tx, ctx.organizationId, "apiAccess", { now: now() });
        await assertEntitlement(tx, ctx.organizationId, "maxApiKeys", { now: now() });
        const created = await tx.apiKeys.create({
          organizationId: ctx.organizationId,
          name: input.name,
          keyPrefix: secret.slice(0, 14),
          keyHash: sha256Hex(secret),
          scopes: input.scopes,
          createdById: actorUserId(ctx),
          expiresAt: input.expiresInDays ? new Date(now().getTime() + input.expiresInDays * 86_400_000) : null,
          lastUsedAt: null,
          revokedAt: null,
        });
        await appendAudit(tx, ctx, {
          action: "apikey.created",
          targetType: "ApiKey",
          targetId: created.id,
          after: { name: created.name, scopes: created.scopes, expiresAt: created.expiresAt },
        });
        return created;
      });
      return { apiKey: view(key), secret };
    },

    async revoke(ctx: TenantContext, id: string): Promise<ApiKeyView> {
      assertPermission(ctx, "apikeys:manage");
      return store.transaction(async (tx) => {
        const existing = await tx.apiKeys.findById(ctx.organizationId, id);
        if (!existing) throw new NotFoundError("API key");
        const revoked = await tx.apiKeys.revoke(ctx.organizationId, id, now());
        if (!revoked) throw new ConflictError("ALREADY_REVOKED", "This key is already revoked.");
        await appendAudit(tx, ctx, {
          action: "apikey.revoked",
          targetType: "ApiKey",
          targetId: id,
          before: { name: existing.name, scopes: existing.scopes },
          after: { revokedAt: revoked.revokedAt },
        });
        return view(revoked);
      });
    },

    /**
     * Every failure before the plan check returns the same 401, so a caller cannot tell an
     * unknown key from a revoked or expired one.
     */
    async authenticate(presented: string | null, meta: RequestMeta): Promise<TenantContext> {
      const invalid = () => new UnauthenticatedError("The API key is missing, invalid, expired, or revoked.", "INVALID_API_KEY");
      if (!presented || !KEY_PATTERN.test(presented)) throw invalid();
      const key = await store.apiKeys.findByHash(sha256Hex(presented));
      if (!key || key.revokedAt || (key.expiresAt && key.expiresAt <= now())) throw invalid();
      const organization = await store.organizations.findById(key.organizationId);
      if (!organization || organization.archivedAt) throw invalid();
      const { features, plan } = await loadEntitlements(store, organization.id, now());
      if (!features.apiAccess)
        throw new FeatureDisabledError("apiAccess", plan.tier, "API access is not enabled for this workspace.");
      await store.apiKeys.touch(key.id, now(), new Date(now().getTime() - TOUCH_INTERVAL_MS));
      return createVerifiedContext(
        organization,
        { type: "apiKey", apiKeyId: key.id, name: key.name, scopes: key.scopes },
        meta,
      );
    },
  };
}
export type ApiKeyService = ReturnType<typeof createApiKeyService>;
