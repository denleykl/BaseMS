import { z } from "zod";
import type { StoreRepositories } from "@/db/store.interface";
import { MEMBER_ROLES, type MemberRole } from "@/domain/types";
import { ConflictError, ForbiddenError, LastOwnerError, NotFoundError } from "@/lib/errors";
import type { ServiceDeps } from "../deps";
import { assertPermission, type Actor, type TenantContext } from "../tenancy/context";
import { canManageRole, roleCan, type Permission } from "../tenancy/permissions";
import { appendAudit } from "./audit.service";
import { notifyRoles } from "./notification.service";
import { emitWebhookEvent } from "./outbox.service";

export const updateMemberSchema = z.object({ role: z.enum(MEMBER_ROLES) }).strict();
export const transferOwnershipSchema = z
  .object({ memberId: z.string().min(1).max(64), demoteSelf: z.boolean().default(true) })
  .strict();

export interface MemberView {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: MemberRole;
  joinedAt: Date;
}

type UserActor = Extract<Actor, { type: "user" }>;

function requireUser(ctx: TenantContext): UserActor {
  if (ctx.actor.type !== "user") throw new ForbiddenError("Only signed-in members can manage the team.");
  return ctx.actor;
}

export function createMembershipService(deps: ServiceDeps) {
  const { store } = deps;

  /**
   * Every membership change runs under the workspace row lock, and re-reads the caller's
   * own role once it holds the lock. The role in `ctx` was read before the lock, so a
   * concurrent demotion could otherwise still act with powers it just lost.
   */
  async function lockAndReadActor(
    tx: StoreRepositories,
    ctx: TenantContext,
    permission: Permission | null,
  ): Promise<{ userId: string; memberId: string; role: MemberRole }> {
    const actor = requireUser(ctx);
    await tx.organizations.lockForUpdate(ctx.organizationId);
    const current = await tx.members.findByUser(ctx.organizationId, actor.userId);
    if (!current) throw new ForbiddenError("You are no longer a member of this workspace.");
    if (permission && !roleCan(current.role, permission))
      throw new ForbiddenError("Your role does not allow this action.", "FORBIDDEN", { required: permission });
    return { userId: actor.userId, memberId: current.id, role: current.role };
  }

  async function assertNotLastOwner(tx: StoreRepositories, organizationId: string): Promise<void> {
    if ((await tx.members.count(organizationId, "OWNER")) <= 1) throw new LastOwnerError();
  }

  return {
    async list(ctx: TenantContext): Promise<MemberView[]> {
      assertPermission(ctx, "members:read");
      return (await store.members.list(ctx.organizationId)).map((member) => ({
        id: member.id,
        userId: member.userId,
        name: member.user.name,
        email: member.user.email,
        role: member.role,
        joinedAt: member.createdAt,
      }));
    },

    async updateRole(ctx: TenantContext, memberId: string, role: MemberRole): Promise<MemberView> {
      assertPermission(ctx, "members:update_role");
      return store.transaction(async (tx) => {
        const actor = await lockAndReadActor(tx, ctx, "members:update_role");
        const target = await tx.members.findById(ctx.organizationId, memberId);
        if (!target) throw new NotFoundError("Member");
        if (!canManageRole(actor.role, target.role) || !canManageRole(actor.role, role))
          throw new ForbiddenError("Only an owner can change owner roles.", "OWNER_REQUIRED");
        const view = {
          id: target.id,
          userId: target.userId,
          name: target.user.name,
          email: target.user.email,
          role,
          joinedAt: target.createdAt,
        };
        if (target.role === role) return view;
        if (target.role === "OWNER") await assertNotLastOwner(tx, ctx.organizationId);
        await tx.members.updateRole(ctx.organizationId, memberId, role);
        await appendAudit(tx, ctx, {
          action: "member.role_updated",
          targetType: "OrganizationMember",
          targetId: memberId,
          before: { role: target.role },
          after: { role, email: target.user.email },
        });
        if (target.userId !== actor.userId)
          await tx.notifications.createMany([
            {
              organizationId: ctx.organizationId,
              userId: target.userId,
              category: "team",
              title: "Your role changed",
              body: `You are now ${role.toLowerCase()} in ${ctx.organization.name}.`,
              linkPath: "/app/team",
              readAt: null,
            },
          ]);
        return view;
      });
    },

    /** Removes another member, or lets any member leave. Both respect last-owner protection. */
    async remove(ctx: TenantContext, memberId: string): Promise<{ left: boolean }> {
      const self = requireUser(ctx).memberId === memberId;
      if (!self) assertPermission(ctx, "members:remove");
      return store.transaction(async (tx) => {
        const actor = await lockAndReadActor(tx, ctx, self ? null : "members:remove");
        const target = await tx.members.findById(ctx.organizationId, memberId);
        if (!target) throw new NotFoundError("Member");
        if (!self && !canManageRole(actor.role, target.role))
          throw new ForbiddenError("Only an owner can remove an owner.", "OWNER_REQUIRED");
        if (target.role === "OWNER") await assertNotLastOwner(tx, ctx.organizationId);
        await tx.members.delete(ctx.organizationId, memberId);
        await tx.sessions.clearActiveOrganization(ctx.organizationId, target.userId);
        await appendAudit(tx, ctx, {
          action: self ? "member.left" : "member.removed",
          targetType: "OrganizationMember",
          targetId: memberId,
          before: { email: target.user.email, role: target.role },
        });
        await emitWebhookEvent(deps, tx, ctx.organizationId, "member.removed", {
          memberId,
          role: target.role,
          left: self,
        });
        if (self)
          await notifyRoles(tx, ctx.organizationId, ["OWNER", "ADMIN"], {
            category: "team",
            title: `${target.user.name} left`,
            body: `${target.user.email} left ${ctx.organization.name}.`,
            linkPath: "/app/team",
          });
        return { left: self };
      });
    },

    async transferOwnership(
      ctx: TenantContext,
      input: z.output<typeof transferOwnershipSchema>,
    ): Promise<{ newOwnerMemberId: string; demotedSelf: boolean }> {
      assertPermission(ctx, "ownership:transfer");
      return store.transaction(async (tx) => {
        const actor = await lockAndReadActor(tx, ctx, "ownership:transfer");
        const target = await tx.members.findById(ctx.organizationId, input.memberId);
        if (!target) throw new NotFoundError("Member");
        if (target.id === actor.memberId)
          throw new ConflictError("ALREADY_OWNER", "Choose another member to transfer ownership to.");
        await tx.members.updateRole(ctx.organizationId, target.id, "OWNER");
        if (input.demoteSelf) await tx.members.updateRole(ctx.organizationId, actor.memberId, "ADMIN");
        await appendAudit(tx, ctx, {
          action: "ownership.transferred",
          targetType: "OrganizationMember",
          targetId: target.id,
          before: { targetRole: target.role, actorRole: "OWNER" },
          after: { targetRole: "OWNER", actorRole: input.demoteSelf ? "ADMIN" : "OWNER", email: target.user.email },
        });
        await tx.notifications.createMany([
          {
            organizationId: ctx.organizationId,
            userId: target.userId,
            category: "team",
            title: "You are now an owner",
            body: `${requireUser(ctx).name} transferred ownership of ${ctx.organization.name} to you.`,
            linkPath: "/app/team",
            readAt: null,
          },
        ]);
        return { newOwnerMemberId: target.id, demotedSelf: input.demoteSelf };
      });
    },
  };
}
export type MembershipService = ReturnType<typeof createMembershipService>;
