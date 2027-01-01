import { defineConfig } from '@playwright/test'

export default defineConfig({
  testMatch: '*.spec.ts',
  forbidOnly: true,
  fullyParallel: true,
  retries: 0,
  reporter: 'list',
  outputDir: '../dist/test-results',
  use: { browserName: 'chromium', headless: true, viewport: { width: 1280, height: 1000 }, offline: true },
})
