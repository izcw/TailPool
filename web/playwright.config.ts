import { defineConfig } from '@playwright/test'

const baseURL = process.env.PF_TEST_URL || 'http://127.0.0.1:4173/'
export default defineConfig({
  testDir: './tests',
  testMatch: '*.spec.ts',
  timeout: 90000,
  workers: 2,
  use: {
    baseURL,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    colorScheme: 'light',
    reducedMotion: 'reduce',
    actionTimeout: 17000,
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      use: {
        browserName: 'chromium',
        viewport: { width: 1440, height: 900 },
        launchOptions: { executablePath: process.env.PW_CHROMIUM },
      },
    },
    {
      name: 'mobile',
      use: {
        browserName: 'webkit',
        viewport: { width: 402, height: 874 },
        isMobile: true,
        hasTouch: true,
        launchOptions: { executablePath: process.env.PW_WEBKIT },
      },
    },
  ],
  webServer: process.env.PF_TEST_URL
    ? undefined
    : {
        command: 'npm run preview -- --port 4173 --host 127.0.0.1 --strictPort',
        url: baseURL,
      },
})
