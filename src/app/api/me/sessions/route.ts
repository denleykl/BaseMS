import { sessionRoute } from "@/server/http/handler";
import { json } from "@/server/http/responses";

export const GET = sessionRoute({}, async ({ app, session }) => {
  const sessions = await app.store.sessions.listActiveForUser(session.user.id, app.now());
  return json({
    data: sessions.map((row) => ({
      id: row.id,
      current: row.id === session.session.id,
      ipAddress: row.ipAddress,
      userAgent: row.userAgent,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
    })),
  });
});

/** Signs out every other device. */
export const DELETE = sessionRoute({}, async ({ app, session }) =>
  json({ revoked: await app.store.sessions.deleteOthersForUser(session.user.id, session.session.id) }),
);
