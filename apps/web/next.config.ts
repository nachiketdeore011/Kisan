import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@kisan/contracts', '@kisan/ui'],
};

export default nextConfig;
