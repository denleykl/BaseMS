import { orgRoute } from "@/server/http/handler";
import { readQuery } from "@/server/http/request";
import { csvDownload } from "@/server/http/responses";
import { recordFilterSchema } from "@/server/services/record.service";

export const GET = orgRoute({ permission: "records:export" }, async ({ app, ctx, request }) => {
  const csv = await app.services.records.exportCsv(ctx, readQuery(request, recordFilterSchema));
  return csvDownload(csv, `${ctx.organization.slug}-records-${app.now().toISOString().slice(0, 10)}.csv`);
});
