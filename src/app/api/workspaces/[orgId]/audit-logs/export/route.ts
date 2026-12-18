import { auditFilterSchema } from "@/server/http/audit-query";
import { orgRoute } from "@/server/http/handler";
import { readQuery } from "@/server/http/request";
import { csvDownload } from "@/server/http/responses";

export const GET = orgRoute({ permission: "audit:export" }, async ({ app, ctx, request }) => {
  const csv = await app.services.audit.exportCsv(ctx, readQuery(request, auditFilterSchema));
  return csvDownload(csv, `${ctx.organization.slug}-audit-${app.now().toISOString().slice(0, 10)}.csv`);
});
