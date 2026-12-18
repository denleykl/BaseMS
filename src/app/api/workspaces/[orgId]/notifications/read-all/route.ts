import { orgRoute } from "@/server/http/handler";
import { json } from "@/server/http/responses";

export const POST = orgRoute({}, async ({ app, ctx }) => json(await app.services.notifications.markAllRead(ctx)));
