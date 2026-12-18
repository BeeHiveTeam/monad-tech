import type { MetadataRoute } from 'next';

// Include stable public destinations only. A deployment does not change all
// pages, so omit lastmod until each page has a reliable revision timestamp.
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    '/', '/overview', '/validators', '/validators/registry', '/validators/compare',
    '/my-delegations', '/network', '/network/concentration', '/incidents', '/beehive',
    '/tools', '/tools/rpcs', '/tools/scripts', '/tools/monitoring', '/tools/monad-tools',
    '/tools/validator-guide',
  ].map(path => ({ url: 'https://monad-tech.com' + path }));
}
