import { apiKeyRoute } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { json } from "@/server/http/responses";
import { toRecordView, updateRecordSchema } from "@/server/services/record.service";

export const GET = apiKeyRoute({ permission: "records:read" }, async ({ app, ctx, param }) =>
  json(toRecordView(await app.services.records.get(ctx, param("id")))),
);

export const PATCH = apiKeyRoute({ permission: "records:update" }, async ({ app, ctx, request, param }) =>
  json(toRecordView(await app.services.records.update(ctx, param("id"), await readJson(request, updateRecordSchema)))),
);

/** Soft delete. Returns the archived record. */
export const DELETE = apiKeyRoute({ permission: "records:delete" }, async ({ app, ctx, param }) =>
  json(toRecordView(await app.services.records.archive(ctx, param("id")))),
);
