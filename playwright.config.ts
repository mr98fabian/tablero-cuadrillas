import { defineConfig } from 'playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 30000,
  use: {
    baseURL: 'http://localhost:4173',
    screenshot: 'on',
  },
  webServer: {
    command: 'npx vite build --mode test && npx vite preview --port 4173',
    port: 4173,
    reuseExistingServer: true,
    timeout: 30000,
  },
});
