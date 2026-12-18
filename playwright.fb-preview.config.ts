/** E2E de la Bitácora contra un preview deployment real (ver tests/fb-preview/preview.spec.ts). */
import { defineConfig } from 'playwright/test';

export default defineConfig({ testDir: './tests/fb-preview', timeout: 60_000, workers: 1 });
