import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png,woff2}'] },
      manifest: {
        name: 'Tablero de Cuadrillas',
        short_name: 'Cuadrillas',
        description: 'Organigrama visual de cuadrillas — Project Frontier',
        lang: 'es',
        display: 'standalone',
        background_color: '#0F0A0C',
        theme_color: '#850129',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
      },
    }),
  ],
});
