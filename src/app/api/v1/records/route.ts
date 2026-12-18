import { pageSchema, paginated } from "@/lib/pagination";
import { apiKeyRoute } from "@/server/http/handler";
import { withIdempotency } from "@/server/http/idempotency";
import { readJson, readQuery } from "@/server/http/request";
import { json } from "@/server/http/responses";
import { createRecordSchema, recordFilterSchema, toRecordView } from "@/server/services/record.service";

export const GET = apiKeyRoute({ permission: "records:read" }, async ({ app, ctx, request }) => {
  const filter = readQuery(request, recordFilterSchema);
  const page = readQuery(request, pageSchema);
  return json(paginated(await app.services.records.list(ctx, filter, page), page, toRecordView));
});

export const POST = apiKeyRoute({ permission: "records:create" }, async ({ app, ctx, request }) => {
  const input = await readJson(request, createRecordSchema);
  const result = await withIdempotency(
    app,
    {
      key: request.headers.get("idempotency-key"),
      scope: `${ctx.organizationId}:POST /api/v1/records`,
      payload: input,
    },
    async (tx) => ({ status: 201, body: toRecordView(await app.services.records.create(ctx, input, tx)) }),
  );
  return json(result.body, {
    status: result.status,
    headers: result.replayed ? { "Idempotency-Replayed": "true" } : {},
  });
});
