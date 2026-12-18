import { defineConfig } from '@playwright/test'

/** 每例需独立的服务与数据目录，故不用 `webServer`，由 launch 夹具按用例起停。 */
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    browserName: 'chromium',
    trace: 'retain-on-failure',
  },
})
