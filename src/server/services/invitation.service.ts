import { z } from "zod";
import { isUniqueConstraintError, type StoreRepositories } from "@/db/store.interface";
import { INVITABLE_ROLES, type Invitation, type MemberRole } from "@/domain/types";
import { randomToken, sha256Hex } from "@/lib/crypto";
import { AppError, ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import type { AuthSession } from "../auth/provider";
import type { ServiceDeps } from "../deps";
import { assertEntitlement } from "../entitlements/entitlements";
import { emailTemplates } from "../notifications/templates";
import { assertPermission, createVerifiedContext, type RequestMeta, type TenantContext } from "../tenancy/context";
import { canManageRole } from "../tenancy/permissions";
import { appendAudit } from "./audit.service";
import { notifyRoles } from "./notification.service";
import { emitWebhookEvent, enqueueEmail, type OutboxService } from "./outbox.service";

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email({ error: "Enter a valid email address." }));

export const createInvitationSchema = z
  .object({ email: emailSchema, role: z.enum(INVITABLE_ROLES).default("MEMBER") })
  .strict();
export const acceptInvitationSchema = z.object({ token: z.string().min(20).max(200) }).strict();

export interface InvitationView {
  id: string;
  email: string;
  role: MemberRole;
  status: Invitation["status"];
  expiresAt: Date;
  createdAt: Date;
}

export interface InvitationPreview {
  state: "valid" | "expired" | "revoked" | "accepted";
  workspaceName: string;
  email: string;
  role: MemberRole;
}

const invalidInvite = (code: string, message: string) => new AppError(410, code, message);

export function createInvitationService(deps: ServiceDeps, outbox: OutboxService) {
  const { store, env, now } = deps;

  const view = (row: Invitation): InvitationView => ({
    id: row.id,
    email: row.email,
    role: row.role,
    status: row.status === "PENDING" && row.expiresAt <= now() ? "EXPIRED" : row.status,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
  });
  const expiry = () => new Date(now().getTime() + env.INVITATION_TTL_HOURS * 3_600_000);

  const inviterName = (ctx: TenantContext) => (ctx.actor.type === "user" ? ctx.actor.name : "A teammate");

  const queueInviteEmail = (tx: StoreRepositories, ctx: TenantContext, invitation: Invitation, token: string) =>
    enqueueEmail(deps, tx, {
      organizationId: ctx.organizationId,
      to: invitation.email,
      eventType: "invitation.sent",
      content: emailTemplates.invitation(env.APP_NAME, {
        workspace: ctx.organization.name,
        inviter: inviterName(ctx),
        role: invitation.role,
        url: `${env.APP_URL.replace(/\/$/, "")}/invite/${token}`,
        expiresAt: invitation.expiresAt,
      }),
    });

  return {
    async list(ctx: TenantContext): Promise<InvitationView[]> {
      assertPermission(ctx, "members:invite");
      return (await store.invitations.list(ctx.organizationId, "PENDING")).map(view);
    },

    async create(ctx: TenantContext, input: z.output<typeof createInvitationSchema>): Promise<InvitationView> {
      assertPermission(ctx, "members:invite");
      if (ctx.actor.type !== "user" || !canManageRole(ctx.actor.role, input.role))
        throw new ForbiddenError("You cannot invite someone to that role.");
      const invitedById = ctx.actor.userId;
      const token = randomToken();
      const activeKey = `${ctx.organizationId}:${input.email}`;
      const duplicate = () =>
        new ConflictError("INVITATION_EXISTS", "This person already has a pending invitation. Resend it instead.");

      try {
        const { invitation, emailId } = await store.transaction(async (tx) => {
          await tx.organizations.lockForUpdate(ctx.organizationId);
          const existingUser = await tx.users.findByEmail(input.email);
          if (existingUser && (await tx.members.findByUser(ctx.organizationId, existingUser.id)))
            throw new ConflictError("ALREADY_MEMBER", "This person is already in the workspace.");
          const active = await tx.invitations.findActive(ctx.organizationId, input.email);
          if (active && active.expiresAt > now()) throw duplicate();
          if (active)
            await tx.invitations.updateIf(
              ctx.organizationId,
              active.id,
              { status: "PENDING" },
              { status: "EXPIRED", activeKey: null },
            );
          await assertEntitlement(tx, ctx.organizationId, "maxMembers", {
            now: now(),
            reserved: await tx.invitations.countPending(ctx.organizationId, now()),
          });
          const created = await tx.invitations.create({
            organizationId: ctx.organizationId,
            email: input.email,
            role: input.role,
            status: "PENDING",
            tokenHash: sha256Hex(token),
            activeKey,
            invitedById,
            expiresAt: expiry(),
            acceptedAt: null,
            revokedAt: null,
          });
          await appendAudit(tx, ctx, {
            action: "invitation.created",
            targetType: "Invitation",
            targetId: created.id,
            after: { email: created.email, role: created.role, expiresAt: created.expiresAt },
          });
          return { invitation: created, emailId: await queueInviteEmail(tx, ctx, created, token) };
        });
        outbox.dispatchSoon([emailId]);
        return view(invitation);
      } catch (error) {
        if (isUniqueConstraintError(error)) throw duplicate();
        throw error;
      }
    },

    /** Issues a new token and expiry. The previous link stops working immediately. */
    async resend(ctx: TenantContext, id: string): Promise<InvitationView> {
      assertPermission(ctx, "members:invite");
      const token = randomToken();
      const { invitation, emailId } = await store.transaction(async (tx) => {
        await tx.organizations.lockForUpdate(ctx.organizationId);
        const current = await tx.invitations.findById(ctx.organizationId, id);
        if (!current) throw new NotFoundError("Invitation");
        // An expired invite no longer reserves a seat, so reviving it must fit the plan again.
        if (current.status === "PENDING" && current.expiresAt <= now())
          await assertEntitlement(tx, ctx.organizationId, "maxMembers", {
            now: now(),
            reserved: await tx.invitations.countPending(ctx.organizationId, now()),
          });
        const updated = await tx.invitations.updateIf(
          ctx.organizationId,
          id,
          { status: "PENDING" },
          { tokenHash: sha256Hex(token), expiresAt: expiry() },
        );
        if (!updated) throw new ConflictError("INVITATION_NOT_PENDING", "Only pending invitations can be resent.");
        await appendAudit(tx, ctx, {
          action: "invitation.resent",
          targetType: "Invitation",
          targetId: id,
          before: { expiresAt: current.expiresAt },
          after: { email: updated.email, expiresAt: updated.expiresAt },
        });
        return { invitation: updated, emailId: await queueInviteEmail(tx, ctx, updated, token) };
      });
      outbox.dispatchSoon([emailId]);
      return view(invitation);
    },

    async revoke(ctx: TenantContext, id: string): Promise<void> {
      assertPermission(ctx, "members:invite");
      await store.transaction(async (tx) => {
        const current = await tx.invitations.findById(ctx.organizationId, id);
        if (!current) throw new NotFoundError("Invitation");
        const revoked = await tx.invitations.updateIf(
          ctx.organizationId,
          id,
          { status: "PENDING" },
          { status: "REVOKED", revokedAt: now(), activeKey: null },
        );
        if (!revoked) throw new ConflictError("INVITATION_NOT_PENDING", "Only pending invitations can be revoked.");
        await appendAudit(tx, ctx, {
          action: "invitation.revoked",
          targetType: "Invitation",
          targetId: id,
          before: { email: current.email, role: current.role },
        });
      });
    },

    /** Shown on /invite/[token]. Holding the emailed token is what authorises seeing this. */
    async preview(token: string): Promise<InvitationPreview | null> {
      const invitation = await store.invitations.findByTokenHash(sha256Hex(token));
      if (!invitation) return null;
      const organization = await store.organizations.findById(invitation.organizationId);
      if (!organization || organization.archivedAt) return null;
      const state =
        invitation.status === "ACCEPTED"
          ? "accepted"
          : invitation.status === "REVOKED"
            ? "revoked"
            : invitation.status === "EXPIRED" || invitation.expiresAt <= now()
              ? "expired"
              : "valid";
      return { state, workspaceName: organization.name, email: invitation.email, role: invitation.role };
    },

    /** The same path serves existing users and people who signed up from the invite page. */
    async accept(session: AuthSession, token: string, meta: RequestMeta): Promise<{ organizationId: string; role: MemberRole }> {
      const tokenHash = sha256Hex(token);
      return store.transaction(async (tx) => {
        const found = await tx.invitations.findByTokenHash(tokenHash);
        if (!found) throw new NotFoundError("Invitation");
        const organization = await tx.organizations.lockForUpdate(found.organizationId);
        if (!organization || organization.archivedAt) throw new NotFoundError("Invitation");
        // Read again under the lock: it may have been revoked or resent while we waited.
        const invitation = await tx.invitations.findByTokenHash(tokenHash);
        if (!invitation) throw new NotFoundError("Invitation");
        if (invitation.status === "REVOKED") throw invalidInvite("INVITATION_REVOKED", "This invitation was withdrawn.");
        if (invitation.status === "ACCEPTED") throw invalidInvite("INVITATION_USED", "This invitation was already used.");
        if (invitation.status === "EXPIRED" || invitation.expiresAt <= now())
          throw invalidInvite("INVITATION_EXPIRED", "This invitation has expired. Ask for a new one.");
        if (session.user.email.toLowerCase() !== invitation.email)
          throw new ForbiddenError(
            "This invitation was sent to a different email address. Sign in with that address to accept it.",
            "INVITATION_EMAIL_MISMATCH",
          );
        if (await tx.members.findByUser(organization.id, session.user.id))
          throw new ConflictError("ALREADY_MEMBER", "You are already in this workspace.");
        await assertEntitlement(tx, organization.id, "maxMembers", { now: now() });

        const member = await tx.members.create({
          organizationId: organization.id,
          userId: session.user.id,
          role: invitation.role,
        });
        const accepted = await tx.invitations.updateIf(
          organization.id,
          invitation.id,
          { status: "PENDING", tokenHash },
          { status: "ACCEPTED", acceptedAt: now(), activeKey: null },
        );
        if (!accepted) throw invalidInvite("INVITATION_USED", "This invitation is no longer valid.");
        await tx.sessions.setActiveOrganization(session.session.id, session.user.id, organization.id);

        const ctx = createVerifiedContext(
          organization,
          {
            type: "user",
            userId: session.user.id,
            memberId: member.id,
            role: member.role,
            name: session.user.name,
            email: session.user.email,
          },
          meta,
        );
        await appendAudit(tx, ctx, {
          action: "invitation.accepted",
          targetType: "Invitation",
          targetId: invitation.id,
          after: { email: invitation.email, role: invitation.role, memberId: member.id },
        });
        await emitWebhookEvent(deps, tx, organization.id, "member.joined", { memberId: member.id, role: member.role });
        await notifyRoles(
          tx,
          organization.id,
          ["OWNER", "ADMIN"],
          {
            category: "team",
            title: `${session.user.name} joined`,
            body: `${session.user.email} accepted an invitation as ${invitation.role.toLowerCase()}.`,
            linkPath: "/app/team",
          },
          session.user.id,
        );
        return { organizationId: organization.id, role: member.role };
      });
    },
  };
}
export type InvitationService = ReturnType<typeof createInvitationService>;
