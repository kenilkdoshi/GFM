import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// Booth wifi is the whole reason for the service worker: precache the app
// shell so a repeat visitor's BUILD screen never blocks on the network.
// (No external tile pack to precache — tiles are cut from the visitor's own
// photo at capture time, see src/mosaic/engine.ts.)
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg'],
      manifest: {
        name: 'GoForMosaic',
        short_name: 'GoForMosaic',
        description: 'Turn your photo into a mosaic of itself',
        theme_color: '#0B0B0D',
        background_color: '#0B0B0D',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        // Placeholder mark only — swap in real branded PNG icons (192/512,
        // plus a maskable 512) before an iOS launch. Safari's "Add to Home
        // Screen" ignores SVG manifest icons, unlike Chrome/Android.
        icons: [{ src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      workbox: {
        // Precache app shell + atlas eagerly; runtime-cache anything else
        // same-origin so a second booth visit is instant even on bad wifi.
        globPatterns: ['**/*.{js,css,html,svg,png,jpg,json,woff2}'],
        runtimeCaching: [
          {
            urlPattern: ({ sameOrigin }) => sameOrigin,
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'gfm-runtime' },
          },
        ],
      },
    }),
  ],
  build: {
    target: 'es2020',
  },
});
