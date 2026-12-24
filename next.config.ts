import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Lets a second dev server run next to the default one without sharing its build folder.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  // The WebGL game owns its canvas for the whole page life and must mount exactly once.
  reactStrictMode: false,
  // Keeps the dev server from writing an AGENTS.md into the repository.
  agentRules: false,
  devIndicators: false,
  allowedDevOrigins: ["127.0.0.1"],
  experimental: { agentUpgrade: false },
  serverExternalPackages: ["@electric-sql/pglite"],
};

export default nextConfig;
