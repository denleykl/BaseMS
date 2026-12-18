import { orgRoute } from "@/server/http/handler";
import { json } from "@/server/http/responses";
import { toRecordView } from "@/server/services/record.service";

export const POST = orgRoute({ permission: "records:restore" }, async ({ app, ctx, param }) =>
  json(toRecordView(await app.services.records.restore(ctx, param("recordId")))),
);
