import { createBetterAuth, type AuthDeps } from "@/lib/auth";
import type { AuthProvider } from "./provider";

export function createBetterAuthProvider(deps: AuthDeps): AuthProvider {
  const auth = createBetterAuth(deps);
  return {
    mode: "better-auth",
    getSession: async (headers) => {
      const result = await auth.api.getSession({ headers });
      if (!result) return null;
      const { session, user } = result;
      return {
        session: {
          id: session.id,
          userId: session.userId,
          expiresAt: new Date(session.expiresAt),
          activeOrganizationId: session.activeOrganizationId ?? null,
        },
        user: { id: user.id, name: user.name, email: user.email, emailVerified: user.emailVerified },
      };
    },
    handle: (request) => auth.handler(request),
  };
}
