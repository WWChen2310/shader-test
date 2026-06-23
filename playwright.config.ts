import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 15_000,
  use: {
    baseURL: 'http://localhost:5173',
    headless: true,
    // Use hardware/ANGLE GL instead of the default SwiftShader software path.
    // The feedback-buffer examples (e.g. 05-rain-on-glass) need float render targets
    // and reliable pixel readback, which SwiftShader handles poorly (context loss).
    launchOptions: {
      args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl'],
    },
  },
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:5173',
    reuseExistingServer: !process.env['CI'],
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
});
