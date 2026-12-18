import { EnvValidationError, getEnv } from "./env";

/** Next.js logs an error thrown while starting but keeps listening. A misconfigured server must not. */
export function validateEnvOrExit(): void {
  try {
    getEnv();
  } catch (error) {
    if (!(error instanceof EnvValidationError)) throw error;
    console.error(`\n${error.message}\n`);
    // `globalThis.` because Next.js also analyses this file for the Edge runtime, which we never use.
    globalThis.process.exit(1);
  }
}
