import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The local app is often opened at 127.0.0.1 while Next starts on localhost.
  allowedDevOrigins: ['127.0.0.1'],
};

export default nextConfig;
