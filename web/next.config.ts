import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["qprint.test"],
  devIndicators: false,
  cacheComponents: true,
  partialPrefetching: true,
  outputFileTracingExcludes: {
    "/*": ["./storage/documents/**/*"],
  },
  experimental: {
    // Next.js 16.4 can repeatedly reload tabs after restoring its development build cache.
    turbopackFileSystemCacheForDev: false,
  },
  headers() {
    return [{ source: "/owner/queue/pair", headers: [
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
      { key: "Referrer-Policy", value: "no-referrer" },
    ] }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
