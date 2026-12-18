import { z } from "zod";
import type { AuditLogView } from "../services/audit.service";

const date = z.union([z.iso.datetime({ offset: true }), z.iso.date()], { error: "Use an ISO 8601 date." });

/** A bare `to` date includes that whole day. */
export const auditFilterSchema = z
  .object({
    action: z.string().trim().max(80).optional(),
    targetType: z.string().trim().max(80).optional(),
    actorUserId: z.string().trim().max(64).optional(),
    from: date.optional(),
    to: date.optional(),
  })
  .transform(({ from, to, ...rest }) => ({
    ...rest,
    ...(from ? { from: new Date(from) } : {}),
    ...(to ? { to: new Date(to.length === 10 ? `${to}T23:59:59.999Z` : to) } : {}),
  }));

export const auditView = (row: AuditLogView) => ({
  id: row.id,
  action: row.action,
  actor: { userId: row.actorUserId, apiKeyId: row.actorApiKeyId, label: row.actorLabel },
  targetType: row.targetType,
  targetId: row.targetId,
  before: row.beforeJson,
  after: row.afterJson,
  requestId: row.requestId,
  createdAt: row.createdAt,
});
