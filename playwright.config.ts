import { defineConfig, devices } from '@playwright/test';

/**
 * E2E（docs/spec.md 11）。本番ビルドを vite preview で配り、Chrome と WebKit（Safari と同じエンジン）で動かす。
 * GitHub の API は e2e/github-mock.ts の偽物に差し替える（実際の GitHub には通信しない）。
 * Chrome はこの PC に入っているものを使う（channel: 'chrome'）。WebKit は npx playwright install webkit で入れる。
 */
const PORT = 4173;

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}/`,
    viewport: { width: 820, height: 1180 },
    deviceScaleFactor: 2,
    hasTouch: false,
    // Service Worker が受け持つページの通信は、WebKit では page.route で差し替えられない（Playwright の制約）。
    // 偽物の GitHub を確実に使うため、ふだんは止める。オフラインのテストだけ許す
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chrome', use: { ...devices['Desktop Chrome'], channel: 'chrome', viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, hasTouch: false, serviceWorkers: 'block' } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, hasTouch: false, serviceWorkers: 'block' } },
  ],
  webServer: {
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
