import { pageSchema, paginated } from "@/lib/pagination";
import { orgRoute } from "@/server/http/handler";
import { readJson, readQuery } from "@/server/http/request";
import { json } from "@/server/http/responses";
import { createRecordSchema, recordFilterSchema, toRecordView } from "@/server/services/record.service";

export const GET = orgRoute({ permission: "records:read" }, async ({ app, ctx, request }) => {
  const filter = readQuery(request, recordFilterSchema);
  const page = readQuery(request, pageSchema);
  return json(paginated(await app.services.records.list(ctx, filter, page), page, toRecordView));
});

export const POST = orgRoute({ permission: "records:create" }, async ({ app, ctx, request }) =>
  json(toRecordView(await app.services.records.create(ctx, await readJson(request, createRecordSchema))), {
    status: 201,
  }),
);
