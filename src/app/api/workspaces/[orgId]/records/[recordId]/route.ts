import { orgRoute } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { json } from "@/server/http/responses";
import { toRecordView, updateRecordSchema } from "@/server/services/record.service";

export const GET = orgRoute({ permission: "records:read" }, async ({ app, ctx, param }) =>
  json(toRecordView(await app.services.records.get(ctx, param("recordId")))),
);

export const PATCH = orgRoute({ permission: "records:update" }, async ({ app, ctx, request, param }) =>
  json(
    toRecordView(
      await app.services.records.update(ctx, param("recordId"), await readJson(request, updateRecordSchema)),
    ),
  ),
);

/** Soft delete: the record moves to ARCHIVED and can be restored. */
export const DELETE = orgRoute({ permission: "records:delete" }, async ({ app, ctx, param }) =>
  json(toRecordView(await app.services.records.archive(ctx, param("recordId")))),
);
