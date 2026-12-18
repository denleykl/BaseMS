import "dotenv/config";
import { createApp } from "../src/server/container";
import { DEMO_ORGS, DEMO_PASSWORD, demoEmail, seedDemoData } from "../src/server/seed/demo";

/** Loads the two demo workspaces into PostgreSQL. Safe to run twice. */
async function main(): Promise<void> {
  const app = await createApp({ seed: false });
  try {
    if (app.env.DATA_DRIVER !== "postgres")
      throw new Error("Set DATA_DRIVER=postgres. The memory store seeds itself when the app starts.");
    if (app.env.isProduction && !app.env.SEED_DEMO_DATA)
      throw new Error("Refusing to add demo users with a public password to production. Set SEED_DEMO_DATA=true to override.");
    const created = await seedDemoData(app);
    const [org] = DEMO_ORGS;
    console.log(created && org ? `Seeded. Sign in as ${demoEmail(org, "OWNER")} with ${DEMO_PASSWORD}` : "Demo data is already there.");
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
