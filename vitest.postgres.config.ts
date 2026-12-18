import { mergeConfig } from "vitest/config";
import base from "./vitest.config";

/**
 * The same suite against PostgreSQL. Set TEST_DATABASE_URL to a throwaway database that
 * already has the migrations applied: every test truncates it.
 */
export default mergeConfig(base, {
  test: {
    fileParallelism: false,
    env: { TEST_DRIVER: "postgres" },
  },
});
