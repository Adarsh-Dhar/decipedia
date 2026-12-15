import type { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Decipedia — Knowledge belongs to everyone',
    short_name: 'Decipedia',
    description: 'Discover, create, and improve knowledge together in an open commons with transparent contributions and verifiable history.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#F7F8F5',
    theme_color: '#121A16',
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
      { src: '/icon-light-32x32.png', sizes: '32x32', type: 'image/png' },
      { src: '/apple-icon.png', sizes: '180x180', type: 'image/png' },
    ],
  }
}
