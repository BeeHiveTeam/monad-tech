import type { NextConfig } from "next";

const securityHeaders = [
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // Extended to match Cloudflare's policy and avoid conflicting duplicate headers.
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Keep WebSocket's optional native helpers out of the server bundle.
  serverExternalPackages: ['ws'],
  reactStrictMode: true,
  async redirects() {
    return [{ source: '/atlas', destination: '/', permanent: true }];
  },
  async headers() {
    return [
      { source: '/(.*)', headers: securityHeaders },
      { source: '/monad-tools-demo.html', headers: [{ key: 'X-Robots-Tag', value: 'noindex, follow' }] },
    ];
  },
};

export default nextConfig;
