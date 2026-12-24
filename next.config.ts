import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  turbopack: { root: process.cwd() },
  // ExcelJS loads optional storage adapters lazily through Node.
  serverExternalPackages: ["exceljs"],
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "no-referrer" },
        {
          key: "Strict-Transport-Security",
          value: "max-age=63072000; includeSubDomains; preload",
        },
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
      ],
    }];
  },
  allowedDevOrigins: ["100.79.132.36"],
};

export default nextConfig;
