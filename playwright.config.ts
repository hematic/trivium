import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  timeout: 60000,
  use: { baseURL: 'http://127.0.0.1:41730', headless: true },
  webServer: {
    command: 'node tests/browser-server.mjs',
    url: 'http://127.0.0.1:41730/api/health',
    reuseExistingServer: false,
    timeout: 30000,
  },
});
