import type { Metadata } from 'next';

export function pageMetadata(path: string, title: string, description: string): Metadata {
  const url = 'https://monad-tech.com' + path;
  const image = 'https://monad-tech.com/og-image.svg';
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { type: 'website', siteName: 'Monad Tech', url, title, description, images: [image] },
    twitter: { card: 'summary_large_image', title, description, images: [image] },
  };
}
