import { pageSchema, paginated } from "@/lib/pagination";
import { auditFilterSchema, auditView } from "@/server/http/audit-query";
import { apiKeyRoute } from "@/server/http/handler";
import { readQuery } from "@/server/http/request";
import { json } from "@/server/http/responses";

export const GET = apiKeyRoute({ permission: "audit:read" }, async ({ app, ctx, request }) => {
  const page = readQuery(request, pageSchema);
  const result = await app.services.audit.list(ctx, readQuery(request, auditFilterSchema), page);
  return json(paginated(result, page, auditView));
});
