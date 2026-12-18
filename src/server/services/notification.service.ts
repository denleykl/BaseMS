import type { Page, PageRequest, StoreRepositories } from "@/db/store.interface";
import type { MemberRole, Notification } from "@/domain/types";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import type { ServiceDeps } from "../deps";
import type { TenantContext } from "../tenancy/context";

export interface NotificationContent {
  category: "team" | "billing" | "records" | "integrations" | "security";
  title: string;
  body: string;
  linkPath?: string;
}

/** Fans out in the caller's transaction to everyone holding one of the roles. */
export async function notifyRoles(
  tx: StoreRepositories,
  organizationId: string,
  roles: readonly MemberRole[],
  content: NotificationContent,
  exceptUserId: string | null = null,
): Promise<void> {
  const members = await tx.members.list(organizationId);
  await tx.notifications.createMany(
    members
      .filter((member) => roles.includes(member.role) && member.userId !== exceptUserId)
      .map((member) => ({
        organizationId,
        userId: member.userId,
        category: content.category,
        title: content.title,
        body: content.body,
        linkPath: content.linkPath ?? null,
        readAt: null,
      })),
  );
}

/** Notifications are personal: every query is scoped to the workspace and the caller. */
export function createNotificationService({ store, now }: ServiceDeps) {
  const self = (ctx: TenantContext): string => {
    if (ctx.actor.type !== "user") throw new ForbiddenError("Notifications belong to signed-in members.");
    return ctx.actor.userId;
  };
  return {
    async list(ctx: TenantContext, filter: { unreadOnly?: boolean }, page: PageRequest): Promise<Page<Notification>> {
      return store.notifications.list(ctx.organizationId, self(ctx), filter, page);
    },
    async countUnread(ctx: TenantContext): Promise<number> {
      return store.notifications.countUnread(ctx.organizationId, self(ctx));
    },
    async markRead(ctx: TenantContext, id: string): Promise<Notification> {
      const updated = await store.notifications.markRead(ctx.organizationId, self(ctx), id, now());
      if (!updated) throw new NotFoundError("Notification");
      return updated;
    },
    async markAllRead(ctx: TenantContext): Promise<{ updated: number }> {
      return { updated: await store.notifications.markAllRead(ctx.organizationId, self(ctx), now()) };
    },
  };
}
export type NotificationService = ReturnType<typeof createNotificationService>;
