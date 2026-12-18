import { z } from "zod";
import { orgRoute } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { json } from "@/server/http/responses";

const MAX_BYTES = 2 * 1024 * 1024;
const schema = z.object({ csv: z.string().min(1, "The file is empty."), dryRun: z.boolean().default(false) }).strict();

/** 200 when rows were written (or a dry run passed); 422 with a per-row report when nothing was. */
export const POST = orgRoute({ permission: "records:import" }, async ({ app, ctx, request }) => {
  const { csv, dryRun } = await readJson(request, schema, MAX_BYTES);
  const result = await app.services.records.importCsv(ctx, csv, { dryRun });
  return json(result, { status: result.errors.length > 0 ? 422 : 200 });
});
