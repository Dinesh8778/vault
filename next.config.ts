import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  turbopack: { root: process.cwd() },
  // ExcelJS loads optional storage adapters lazily through Node.
  serverExternalPackages: ["exceljs"],
  // Allow multipart overhead and base64 for the existing 10 MiB workbook limit.
  experimental: { proxyClientMaxBodySize: "16mb" },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
      ],
    }];
  },
  allowedDevOrigins: ["100.79.132.36"],
};

export default nextConfig;
