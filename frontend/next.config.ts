import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "vsoft.avmlabs.com",
      },
    ],
  },
};

export default nextConfig;
