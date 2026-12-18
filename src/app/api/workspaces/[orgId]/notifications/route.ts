import { z } from "zod";
import { pageSchema, paginated } from "@/lib/pagination";
import { orgRoute } from "@/server/http/handler";
import { readQuery } from "@/server/http/request";
import { json } from "@/server/http/responses";
import type { Notification } from "@/domain/types";

const filterSchema = z.object({ unread: z.enum(["true", "false"]).default("false") });

const view = ({ id, category, title, body, linkPath, readAt, createdAt }: Notification) => ({
  id, category, title, body, linkPath, readAt, createdAt,
});

/** Always the caller's own notifications, whatever their role. */
export const GET = orgRoute({}, async ({ app, ctx, request }) => {
  const { unread } = readQuery(request, filterSchema);
  const page = readQuery(request, pageSchema);
  const result = await app.services.notifications.list(ctx, { unreadOnly: unread === "true" }, page);
  return json({ ...paginated(result, page, view), unread: await app.services.notifications.countUnread(ctx) });
});
