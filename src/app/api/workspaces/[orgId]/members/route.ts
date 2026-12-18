import { orgRoute } from "@/server/http/handler";
import { json } from "@/server/http/responses";

export const GET = orgRoute({ permission: "members:read" }, async ({ app, ctx }) =>
  json({ data: await app.services.members.list(ctx) }),
);
