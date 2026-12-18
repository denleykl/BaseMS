import { hashPassword } from "better-auth/crypto";
import type { MemberRole, PlanTier, RecordStatus } from "@/domain/types";
import { sha256Hex } from "@/lib/crypto";
import type { ServiceDeps } from "../deps";

/** Shown on /dev. Only ever seeded into development or a throwaway database. */
export const DEMO_PASSWORD = "Demo-Passw0rd!";

interface DemoOrg {
  key: "a" | "b";
  name: string;
  slug: string;
  plan: PlanTier;
  brandColor: string;
  people: Record<MemberRole, string>;
}

export const DEMO_ORGS: readonly DemoOrg[] = [
  {
    key: "a",
    name: "Org A",
    slug: "org-a",
    plan: "PRO",
    brandColor: "#1F5F4A",
    people: { OWNER: "Amina Otieno", ADMIN: "Brian Mwangi", MEMBER: "Carol Njeri", VIEWER: "David Kiprop" },
  },
  {
    key: "b",
    name: "Org B",
    slug: "org-b",
    plan: "FREE",
    brandColor: "#8A3B12",
    people: { OWNER: "Esther Wambui", ADMIN: "Farid Hassan", MEMBER: "Grace Achieng", VIEWER: "Henry Mutua" },
  },
];

export const demoEmail = (org: Pick<DemoOrg, "key">, role: MemberRole) => `${role.toLowerCase()}@org-${org.key}.test`;

const ADJECTIVES = ["Quarterly", "Regional", "Pilot", "Standard", "Extended", "Interim", "Primary", "Seasonal"];
const NOUNS = ["review", "agreement", "allocation", "inspection", "request", "renewal", "schedule", "assessment"];
const TAGS = ["priority", "north", "south", "follow-up", "internal", "partner"];
const HOUR = 3_600_000;

/** Deterministic sample workspaces. A second run is a no-op. */
export async function seedDemoData({ store, env, logger, now }: ServiceDeps): Promise<boolean> {
  const [firstOrg] = DEMO_ORGS;
  if (!firstOrg || (await store.users.findByEmail(demoEmail(firstOrg, "OWNER")))) return false;
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const base = now().getTime();
  const ago = (hours: number) => new Date(base - hours * HOUR);

  for (const org of DEMO_ORGS)
    await store.transaction(async (tx) => {
      const organization = await tx.organizations.create({
        name: org.name,
        slug: org.slug,
        archivedAt: null,
        createdAt: ago(24 * 40),
      });
      const organizationId = organization.id;
      const userIds = {} as Record<MemberRole, string>;
      let order = 0;
      for (const [role, name] of Object.entries(org.people) as Array<[MemberRole, string]>) {
        const user = await tx.users.create({ name, email: demoEmail(org, role), emailVerified: true, image: null });
        await tx.accounts.create({
          userId: user.id,
          accountId: user.id,
          providerId: "credential",
          password: passwordHash,
        });
        await tx.members.create({ organizationId, userId: user.id, role, createdAt: ago(24 * 40 - order) });
        userIds[role] = user.id;
        order += 1;
      }
      await tx.settings.create({
        organizationId,
        displayName: org.name,
        brandColor: org.brandColor,
        timezone: env.DEFAULT_TIMEZONE,
        currency: env.DEFAULT_CURRENCY,
        taxIdLabel: org.key === "a" ? "KRA PIN" : null,
        featureFlags: {},
      });
      const paid = org.plan !== "FREE";
      await tx.subscriptions.create({
        organizationId,
        planTier: org.plan,
        status: "ACTIVE",
        currentPeriodStart: ago(24 * 9),
        currentPeriodEnd: paid ? new Date(base + 21 * 24 * HOUR) : null,
        externalProvider: paid ? "mpesa-daraja-kit" : null,
        externalRef: paid ? "SEED-REF-001" : null,
        lastEventAt: paid ? ago(24 * 9) : null,
      });
      if (paid)
        await tx.billingEvents.create({
          organizationId,
          dedupeKey: `mpesa-daraja-kit:seed-${org.key}-001`,
          payloadHash: sha256Hex(`seed-${org.key}-001`),
          provider: "mpesa-daraja-kit",
          eventType: "payment.succeeded",
          amountMinor: 950_000,
          currency: "KES",
          status: "PROCESSED",
          statusReason: null,
          rawPayload: { seeded: true },
          processedAt: ago(24 * 9),
          createdAt: ago(24 * 9),
        });

      const total = org.key === "a" ? 34 : 12;
      const statuses: RecordStatus[] = ["ACTIVE", "ACTIVE", "DRAFT", "ACTIVE", "DRAFT", "ARCHIVED"];
      await tx.records.createMany(
        Array.from({ length: total }, (_, index) => {
          const status = statuses[index % statuses.length] ?? "DRAFT";
          const createdAt = ago(index * 19 + 2);
          return {
            organizationId,
            code: `REC-${String(total - index).padStart(4, "0")}`,
            title: `${ADJECTIVES[index % ADJECTIVES.length]} ${NOUNS[(index * 3) % NOUNS.length]}`,
            status,
            summary: index % 3 === 0 ? "Sample record. Rename StarterRecord to your own entity when you remodel." : null,
            amountKes: index % 4 === 3 ? null : 1_500 + ((index * 7_919) % 180_000),
            tags: [TAGS[index % TAGS.length] ?? "internal", ...(index % 5 === 0 ? ["priority"] : [])].filter(
              (tag, position, all) => all.indexOf(tag) === position,
            ),
            metadata: { source: "seed" },
            createdById: userIds.OWNER,
            updatedById: userIds.OWNER,
            archivedAt: status === "ARCHIVED" ? createdAt : null,
            createdAt,
            updatedAt: createdAt,
          };
        }),
      );

      const audit = (hours: number, role: MemberRole, action: string, targetType: string, after: Record<string, string>) =>
        tx.auditLogs.append({
          organizationId,
          actorUserId: userIds[role],
          actorApiKeyId: null,
          action,
          targetType,
          targetId: null,
          beforeJson: null,
          afterJson: after,
          requestId: "seed",
          ipAddress: null,
          createdAt: ago(hours),
        });
      await audit(24 * 40, "OWNER", "org.created", "Organization", { name: org.name, slug: org.slug });
      await audit(70, "ADMIN", "invitation.accepted", "Invitation", { email: demoEmail(org, "VIEWER"), role: "VIEWER" });
      await audit(21, "MEMBER", "record.created", "StarterRecord", { code: `REC-${String(total - 1).padStart(4, "0")}` });
      await audit(2, "OWNER", "record.created", "StarterRecord", { code: `REC-${String(total).padStart(4, "0")}` });

      await tx.notifications.createMany(
        (Object.values(userIds) as string[]).map((userId) => ({
          organizationId,
          userId,
          category: "team",
          title: `Welcome to ${org.name}`,
          body: "This workspace holds sample data. Everything here can be edited.",
          linkPath: "/app",
          readAt: null,
          createdAt: ago(1),
        })),
      );
    });
  logger.info({ organizations: DEMO_ORGS.map((org) => org.slug) }, "demo data seeded");
  return true;
}
