import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/preview', outputDir: './test-results-delivery', workers: 1, fullyParallel: false, timeout: 45000,
  reporter: 'list', use: { baseURL: 'http://localhost:3200', trace: 'retain-on-failure' },
});
