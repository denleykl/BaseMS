import { orgRoute } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { json } from "@/server/http/responses";
import { bulkActionSchema } from "@/server/services/record.service";

/** The permission depends on the action, so the service checks it. */
export const POST = orgRoute({}, async ({ app, ctx, request }) =>
  json(await app.services.records.bulk(ctx, await readJson(request, bulkActionSchema))),
);
