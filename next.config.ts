import type { NextConfig } from "next";
import { isProductionRuntime, isStandaloneBuild } from "./src/config/env";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), browsing-topics=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  // Browsers ignore this header over plain http, so it is safe behind a local compose stack.
  ...(isProductionRuntime()
    ? [{ key: "Strict-Transport-Security", value: "max-age=31536000" }]
    : []),
];

/** Content-Security-Policy carries a per-request nonce, so src/proxy.ts sets it. */
const nextConfig: NextConfig = {
  // The Docker image sets this; `npm start` needs the regular output.
  ...(isStandaloneBuild() ? { output: "standalone" as const } : {}),
  poweredByHeader: false,
  reactStrictMode: true,
  // AGENTS.md is ours; stop `next dev` from rewriting it.
  agentRules: false,
  experimental: { agentUpgrade: false },
  serverExternalPackages: ["pino", "pg"],
  allowedDevOrigins: ["127.0.0.1"],
  headers: async () => [{ source: "/:path*", headers: securityHeaders }],
};

export default nextConfig;
