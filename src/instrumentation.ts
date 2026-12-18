/** Runs once when the server starts. A bad configuration stops the process here. */
export async function register(): Promise<void> {
  const { validateEnvOrExit } = await import("@/config/validate-on-boot");
  validateEnvOrExit();
}
