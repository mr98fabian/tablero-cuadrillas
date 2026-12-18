/**
 * Build PROPIO de la Bitácora del Foreman (ruta secreta /f/), separado del organigrama:
 * base '/f/', salida en dist/f (servida por el middleware solo con cookie válida),
 * service worker propio con scope /f/ y registerType 'prompt' (no recarga a mitad de una captura).
 * El manifest NO se genera aquí: lo sirve el middleware dinámicamente (start_url que pasa por la puerta).
 */
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  root: 'src/bitacora',
  base: '/f/',
  publicDir: false,
  build: { outDir: '../../dist/f', emptyOutDir: true, sourcemap: false },
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      manifest: false,
      filename: 'sw.js',
      scope: '/f/',
      workbox: {
        cacheId: 'fb-bitacora',
        globPatterns: ['**/*.{js,css,html,woff2}'],
        navigateFallback: '/f/index.html',
        // Solo el shell y el arranque del ícono se sirven desde caché; /f/<token> SIEMPRE va al servidor.
        navigateFallbackAllowlist: [/^\/f\/$/, /^\/f\/index\.html$/, /^\/f\/l\//],
        cleanupOutdatedCaches: true,
        clientsClaim: false,
        skipWaiting: false,
      },
    }),
  ],
});
