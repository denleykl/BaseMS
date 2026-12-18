import { z } from "zod";
import { isUniqueConstraintError } from "@/db/store.interface";
import type { MemberRole, WorkspaceSettings } from "@/domain/types";
import { FEATURES, FEATURE_LABELS, type Feature } from "@/domain/plans";
import { randomToken } from "@/lib/crypto";
import { ConflictError, FeatureDisabledError, NotFoundError } from "@/lib/errors";
import { toJsonValue } from "@/lib/json";
import type { AuthSession } from "../auth/provider";
import type { ServiceDeps } from "../deps";
import { loadEntitlements, parseFeatureFlags } from "../entitlements/entitlements";
import { assertPermission, createVerifiedContext, type RequestMeta, type TenantContext } from "../tenancy/context";
import { appendAudit } from "./audit.service";

const timezone = z.string().refine(
  (value) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  },
  { error: "Use an IANA time zone, such as Africa/Nairobi." },
);

const supportedCurrencies = new Set(Intl.supportedValuesOf("currency"));
const currency = z
  .string()
  .trim()
  .toUpperCase()
  .refine((value) => supportedCurrencies.has(value), { error: "Use an ISO 4217 code, such as KES." });

const slug = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "Use at least 3 characters.")
  .max(48)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers, and single hyphens.");

export const createWorkspaceSchema = z.object({
  name: z.string().trim().min(2, "Use at least 2 characters.").max(80),
  slug: slug.optional(),
});
export type CreateWorkspaceInput = z.output<typeof createWorkspaceSchema>;

export const updateSettingsSchema = z
  .object({
    displayName: z.string().trim().min(2).max(80),
    brandColor: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, "Use a hex colour, such as #1F5F4A.").toUpperCase(),
    timezone,
    currency,
    taxIdLabel: z.string().trim().max(40).nullable().transform((value) => value || null),
    featureFlags: z.partialRecord(z.enum(FEATURES), z.boolean()),
  })
  .partial()
  .strict()
  .refine((value) => Object.keys(value).length > 0, { error: "Send at least one setting to change." });
export type UpdateSettingsInput = z.output<typeof updateSettingsSchema>;

export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  role: MemberRole;
  brandColor: string;
}

export interface SettingsView {
  organizationId: string;
  slug: string;
  displayName: string;
  brandColor: string;
  timezone: string;
  currency: string;
  taxIdLabel: string | null;
  featureFlags: Partial<Record<Feature, boolean>>;
  updatedAt: Date;
}

function slugify(name: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return base.length >= 3 ? base : `workspace-${base || "new"}`;
}

const randomSuffix = () => randomToken(6).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5).padEnd(3, "0");

function view(ctx: TenantContext, settings: WorkspaceSettings): SettingsView {
  const { grants: _grants, ...featureFlags } = parseFeatureFlags(settings.featureFlags);
  return {
    organizationId: settings.organizationId,
    slug: ctx.organization.slug,
    displayName: settings.displayName,
    brandColor: settings.brandColor,
    timezone: settings.timezone,
    currency: settings.currency,
    taxIdLabel: settings.taxIdLabel,
    featureFlags,
    updatedAt: settings.updatedAt,
  };
}

export function createWorkspaceService(deps: ServiceDeps) {
  const { store, env, now } = deps;

  async function insertWorkspace(session: AuthSession, name: string, workspaceSlug: string, meta: RequestMeta) {
    return store.transaction(async (tx) => {
      const organization = await tx.organizations.create({ name, slug: workspaceSlug, archivedAt: null });
      const member = await tx.members.create({
        organizationId: organization.id,
        userId: session.user.id,
        role: "OWNER",
      });
      await tx.settings.create({
        organizationId: organization.id,
        displayName: name,
        brandColor: "#1F5F4A",
        timezone: env.DEFAULT_TIMEZONE,
        currency: env.DEFAULT_CURRENCY,
        taxIdLabel: null,
        featureFlags: {},
      });
      await tx.subscriptions.create({
        organizationId: organization.id,
        planTier: "FREE",
        status: "ACTIVE",
        currentPeriodStart: now(),
        currentPeriodEnd: null,
        externalProvider: null,
        externalRef: null,
        lastEventAt: null,
      });
      const ctx = createVerifiedContext(
        organization,
        {
          type: "user",
          userId: session.user.id,
          memberId: member.id,
          role: "OWNER",
          name: session.user.name,
          email: session.user.email,
        },
        meta,
      );
      await appendAudit(tx, ctx, {
        action: "org.created",
        targetType: "Organization",
        targetId: organization.id,
        after: { name, slug: workspaceSlug, planTier: "FREE" },
      });
      await tx.sessions.setActiveOrganization(session.session.id, session.user.id, organization.id);
      return organization;
    });
  }

  return {
    async listForUser(userId: string): Promise<WorkspaceSummary[]> {
      const memberships = await store.members.listForUser(userId);
      const settings = new Map(
        (await store.settings.listByOrganizations(memberships.map((m) => m.organizationId))).map((s) => [
          s.organizationId,
          s,
        ]),
      );
      return memberships.map(({ organization, role }) => ({
        id: organization.id,
        name: settings.get(organization.id)?.displayName ?? organization.name,
        slug: organization.slug,
        role,
        brandColor: settings.get(organization.id)?.brandColor ?? "#1F5F4A",
      }));
    },

    async create(session: AuthSession, input: CreateWorkspaceInput, meta: RequestMeta): Promise<WorkspaceSummary> {
      const base = input.slug ?? slugify(input.name);
      for (let attempt = 0; ; attempt += 1) {
        const candidate = attempt === 0 ? base : `${base.slice(0, 40)}-${randomSuffix()}`;
        try {
          const organization = await insertWorkspace(session, input.name, candidate, meta);
          return { id: organization.id, name: organization.name, slug: organization.slug, role: "OWNER", brandColor: "#1F5F4A" };
        } catch (error) {
          if (!isUniqueConstraintError(error)) throw error;
          if (input.slug || attempt >= 4)
            throw new ConflictError("SLUG_TAKEN", "That workspace address is already taken.", { slug: candidate });
        }
      }
    },

    /** Verifies membership in the database before the session is touched. */
    async switchActive(session: AuthSession, organizationId: string): Promise<WorkspaceSummary> {
      const membership = (await store.members.listForUser(session.user.id)).find(
        (candidate) => candidate.organizationId === organizationId,
      );
      if (!membership) throw new NotFoundError("Workspace");
      await store.sessions.setActiveOrganization(session.session.id, session.user.id, organizationId);
      const settings = await store.settings.findByOrganization(organizationId);
      return {
        id: organizationId,
        name: settings?.displayName ?? membership.organization.name,
        slug: membership.organization.slug,
        role: membership.role,
        brandColor: settings?.brandColor ?? "#1F5F4A",
      };
    },

    async getSettings(ctx: TenantContext): Promise<SettingsView> {
      assertPermission(ctx, "settings:read");
      const settings = await store.settings.findByOrganization(ctx.organizationId);
      if (!settings) throw new NotFoundError("Workspace settings");
      return view(ctx, settings);
    },

    async updateSettings(ctx: TenantContext, input: UpdateSettingsInput): Promise<SettingsView> {
      assertPermission(ctx, "settings:update");
      if (input.displayName !== undefined) assertPermission(ctx, "workspace:update");
      return store.transaction(async (tx) => {
        await tx.organizations.lockForUpdate(ctx.organizationId);
        const current = await tx.settings.findByOrganization(ctx.organizationId);
        if (!current) throw new NotFoundError("Workspace settings");
        const { plan, features, flags } = await loadEntitlements(tx, ctx.organizationId, now());

        if (input.brandColor !== undefined && input.brandColor !== current.brandColor && !features.customBranding)
          throw new FeatureDisabledError(
            "customBranding",
            plan.tier,
            `Custom branding is not included in the ${plan.label} plan. Upgrade to change the brand colour.`,
          );

        const { featureFlags, ...fields } = input;
        const nextFlags = { ...flags };
        for (const [key, enabled] of Object.entries(featureFlags ?? {}) as Array<[Feature, boolean]>) {
          if (enabled && !plan.features[key] && flags.grants[key] !== true)
            throw new FeatureDisabledError(
              key,
              plan.tier,
              `${FEATURE_LABELS[key]} is not included in the ${plan.label} plan. Upgrade to turn it on.`,
            );
          if (enabled) delete nextFlags[key];
          else nextFlags[key] = false;
        }

        const updated = await tx.settings.update(ctx.organizationId, {
          ...fields,
          ...(featureFlags ? { featureFlags: toJsonValue(nextFlags) } : {}),
        });
        if (!updated) throw new NotFoundError("Workspace settings");
        if (input.displayName !== undefined)
          await tx.organizations.update(ctx.organizationId, { name: input.displayName });

        const changed = Object.keys(input) as Array<keyof UpdateSettingsInput>;
        const pick = (row: WorkspaceSettings) => Object.fromEntries(changed.map((key) => [key, row[key]]));
        await appendAudit(tx, ctx, {
          action: "settings.updated",
          targetType: "WorkspaceSettings",
          targetId: updated.id,
          before: pick(current),
          after: pick(updated),
        });
        return view(ctx, updated);
      });
    },

    /** Archiving ends all access at once: pages, API keys, and webhooks stop resolving the workspace. */
    async archive(ctx: TenantContext, confirmSlug: string): Promise<{ archivedAt: Date }> {
      assertPermission(ctx, "workspace:archive");
      if (confirmSlug !== ctx.organization.slug)
        throw new ConflictError("CONFIRMATION_MISMATCH", "Type the workspace address exactly to confirm.");
      return store.transaction(async (tx) => {
        const organization = await tx.organizations.lockForUpdate(ctx.organizationId);
        if (!organization || organization.archivedAt) throw new NotFoundError("Workspace");
        const archivedAt = now();
        await tx.organizations.update(ctx.organizationId, { archivedAt });
        await tx.sessions.clearActiveOrganization(ctx.organizationId);
        await appendAudit(tx, ctx, {
          action: "org.archived",
          targetType: "Organization",
          targetId: ctx.organizationId,
          before: { archivedAt: null },
          after: { archivedAt },
        });
        return { archivedAt };
      });
    },
  };
}
export type WorkspaceService = ReturnType<typeof createWorkspaceService>;
