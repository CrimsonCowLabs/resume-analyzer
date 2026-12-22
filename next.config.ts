import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  basePath: "/resumeanalyzer",
  output: "standalone",
  // Without these, Next.js looks for a lockfile in parent directories and can
  // pick the wrong root when the repo is checked out as a nested git worktree.
  outputFileTracingRoot: import.meta.dirname,
  turbopack: { root: import.meta.dirname },
  // Nothing resizes images, so leave out sharp's native binaries and their CPU
  // requirements.
  images: { unoptimized: true },
  outputFileTracingExcludes: {
    "**/*": ["node_modules/sharp/**", "node_modules/@img/**"],
  },
  poweredByHeader: false,
  // Stop `next dev` from writing its own instructions into AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
