import { defineConfig, devices } from "@playwright/test";

const port = 4799;
export default defineConfig({
  testDir: "e2e",
  workers: 2,
  timeout: 30_000,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  use: { baseURL: `http://127.0.0.1:${port}`, trace: "on-first-retry", actionTimeout: 7_000 },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: "node server/main.ts",
    url: `http://127.0.0.1:${port}/api/health`,
    env: { PORT: String(port), DATABASE_PATH: ":memory:" },
  },
});
