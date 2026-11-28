import type { NextConfig } from 'next';

const config: NextConfig = {
  // Turbopack (the Next 16 default) resolves NodeNext-style "./x.js" imports to x.ts
  // by itself; the webpack alias below is kept for `next build --webpack`.
  turbopack: {},
  webpack: (cfg) => {
    cfg.resolve.extensionAlias = { '.js': ['.ts', '.tsx', '.js'] };
    return cfg;
  },
  // Native-ish server packages stay outside the bundle.
  serverExternalPackages: ['pg', '@line/bot-sdk'],
};

export default config;
