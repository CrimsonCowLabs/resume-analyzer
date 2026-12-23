import type { NextConfig } from "next";
import { BASE_PATH } from "./app/base-path";

const nextConfig: NextConfig = {
  basePath: BASE_PATH,
  output: "standalone",
  // Without these, Next.js looks for a lockfile in parent directories and can
  // pick the wrong root when the repo is checked out as a nested git worktree.
  outputFileTracingRoot: import.meta.dirname,
  turbopack: { root: import.meta.dirname },
  // Nothing resizes images, so leave out sharp's native binaries and their CPU
  // requirements.
  images: { unoptimized: true },
  // PDF.js wants the canvas package only for drawing, which happens in the
  // browser, so its native binaries stay out for the same reason.
  outputFileTracingExcludes: {
    "**/*": [
      "node_modules/sharp/**",
      "node_modules/@img/**",
      "node_modules/@napi-rs/canvas*/**",
    ],
  },
  // PDF.js finds its own files at run time, so it can't be bundled for the
  // server, and nothing shows the build that Analysis reads these.
  serverExternalPackages: ["pdfjs-dist"],
  outputFileTracingIncludes: {
    "/**": ["node_modules/pdfjs-dist/cmaps/**"],
    // Run as they are, in a process of their own.
    "/resume/{upload,refresh}": [
      "analysis/**",
      "analysis-runner/child.ts",
      "analysis-runner/stop-when-out-of-memory.ts",
    ],
  },
  poweredByHeader: false,
  // Stop `next dev` from writing its own instructions into AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
