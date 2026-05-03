import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Allow cross-origin requests for wallet adapter resources
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
    ];
  },
};

export default nextConfig;
