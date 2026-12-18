import type { Metadata } from "next";
import { z } from "zod";
import { NotificationsView } from "@/components/pages/notifications-view";
import { Pagination } from "@/components/ui";
import { pageSchema } from "@/lib/pagination";
import { getApp } from "@/server/app";
import type { SearchParams } from "@/server/auth-page";
import { requireActiveWorkspace } from "@/server/page-context";
import { hrefWith, pageQuery, workspaceSettings } from "@/server/page-helpers";

export const metadata: Metadata = { title: "Notifications" };
const querySchema = z.object({ page: pageSchema.shape.page, unread: z.literal("1").optional() });

export default async function NotificationsPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireActiveWorkspace();
  const { services } = await getApp();
  const { page, unread } = await pageQuery(searchParams, querySchema);
  const pageSize = 20;
  const [result, unreadCount, settings] = await Promise.all([
    services.notifications.list(ctx, { unreadOnly: unread === "1" }, { page, pageSize }),
    services.notifications.countUnread(ctx),
    workspaceSettings(ctx),
  ]);
  return (
    <NotificationsView
      organizationId={ctx.organizationId}
      timeZone={settings.timezone}
      unreadOnly={unread === "1"}
      unreadCount={unreadCount}
      items={result.items.map(({ id, title, body, linkPath, readAt, createdAt }) => ({ id, title, body, linkPath, read: readAt !== null, createdAt }))}
    >
      <Pagination page={page} total={result.total} totalPages={Math.max(1, Math.ceil(result.total / pageSize))} href={(target) => hrefWith("/app/notifications", { unread, page: target })} />
    </NotificationsView>
  );
}
