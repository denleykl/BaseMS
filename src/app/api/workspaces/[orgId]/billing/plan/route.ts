import { orgRoute } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { json } from "@/server/http/responses";
import { changePlanSchema } from "@/server/services/billing.service";

/** Development and operator seam. Disabled in production unless BILLING_MANUAL_PLAN_CHANGES=true. */
export const PATCH = orgRoute({ permission: "billing:manage" }, async ({ app, ctx, request }) => {
  const { planTier } = await readJson(request, changePlanSchema);
  return json(await app.services.billing.changePlan(ctx, planTier));
});
