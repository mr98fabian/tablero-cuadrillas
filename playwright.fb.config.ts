/**
 * E2E de la Bitácora contra el servidor LOCAL que emula Vercel (scripts/fb-local-server.ts):
 * middleware y api/fb reales, Postgres real (PGlite), Storage emulado. Red cortada DE VERDAD con
 * context.setOffline(true) (Chromium deja de tener red; no es solo navigator.onLine simulado).
 * El token de prueba se genera en cada corrida y nunca se escribe en disco.
 *   npx playwright test -c playwright.fb.config.ts
 * Contra un preview deployment real: ver tests/fb-preview/README.md.
 */
import { randomBytes } from 'node:crypto';
import { defineConfig } from 'playwright/test';

process.env.FB_E2E_TOKEN ??= randomBytes(32).toString('base64url');
const PORT = 4180;

export default defineConfig({
  testDir: './tests/fb-e2e',
  timeout: 180_000,
  workers: 1,
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 3,
    userAgent: 'Mozilla/5.0 (Linux; Android 15; SM-S931U) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    permissions: ['microphone', 'clipboard-read', 'clipboard-write'],
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
    screenshot: 'only-on-failure',
    actionTimeout: 10_000,
  },
  webServer: {
    // ORG_BASELINE_DIST: sirve un build ya hecho (línea base de origin/main) para comparar la regresión del organigrama.
    command: (process.env.ORG_BASELINE_DIST ? '' : 'npx vite build --mode test --logLevel error && npx vite build -c vite.bitacora.config.ts --logLevel error && ')
      + 'npx esbuild scripts/fb-local-server.ts --bundle --platform=node --format=esm --packages=external --outfile=node_modules/.cache/fb-local-server.mjs --log-level=warning && node node_modules/.cache/fb-local-server.mjs',
    port: PORT,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { FB_LOCAL_TOKEN: process.env.FB_E2E_TOKEN!, PORT: String(PORT), ...(process.env.ORG_BASELINE_DIST ? { FB_DIST: process.env.ORG_BASELINE_DIST } : {}) },
  },
});
