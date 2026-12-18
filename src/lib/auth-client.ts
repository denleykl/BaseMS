import { apiFetch } from "./api-client";

/** The same calls work against Better Auth and local-dev; both serve these paths. */
export const authClient = {
  signUp: (input: { name: string; email: string; password: string; callbackURL: string }) =>
    apiFetch("/api/auth/sign-up/email", { method: "POST", body: input }),
  signIn: (input: { email: string; password: string }) =>
    apiFetch("/api/auth/sign-in/email", { method: "POST", body: input }),
  signInWithGoogle: async (callbackURL: string) => {
    const result = await apiFetch<{ url?: string }>("/api/auth/sign-in/social", {
      method: "POST",
      body: { provider: "google", callbackURL },
    });
    if (result.url) window.location.assign(result.url);
  },
  signOut: () => apiFetch("/api/auth/sign-out", { method: "POST", body: {} }),
  resendVerification: (email: string, callbackURL: string) =>
    apiFetch("/api/auth/send-verification-email", { method: "POST", body: { email, callbackURL } }),
  verifyEmail: (token: string) => apiFetch(`/api/auth/verify-email?token=${encodeURIComponent(token)}`),
  requestPasswordReset: (email: string) =>
    apiFetch("/api/auth/request-password-reset", { method: "POST", body: { email } }),
  resetPassword: (token: string, newPassword: string) =>
    apiFetch("/api/auth/reset-password", { method: "POST", body: { token, newPassword } }),
  changePassword: (currentPassword: string, newPassword: string) =>
    apiFetch("/api/auth/change-password", { method: "POST", body: { currentPassword, newPassword } }),
  /** Also renews a session that is past its update age. */
  getSession: () => apiFetch("/api/auth/get-session"),
};
