import { UnauthenticatedError } from "@/lib/errors";
import { apiKeyRoute } from "@/server/http/handler";
import { json } from "@/server/http/responses";

export const GET = apiKeyRoute({}, async ({ ctx }) => {
  if (ctx.actor.type !== "apiKey") throw new UnauthenticatedError();
  return json({
    organization: { id: ctx.organizationId, name: ctx.organization.name, slug: ctx.organization.slug },
    apiKey: { id: ctx.actor.apiKeyId, name: ctx.actor.name, scopes: ctx.actor.scopes },
  });
});
