import { defineConfig } from "@playwright/test";

const FAKES = "http://127.0.0.1:4599";

export default defineConfig({
  testDir: "tests/e2e",
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  use: {
    baseURL: "http://localhost:6970",
    permissions: ["microphone"],
    launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] },
    trace: "retain-on-failure",
  },
  // Builds the production app pointed at the fake services started by the test.
  webServer: {
    command: "npx next build && npx next start -p 6970",
    url: "http://localhost:6970/docs",
    timeout: 300_000,
    reuseExistingServer: false,
    env: {
      NEXT_PUBLIC_SUI_GRPC_URL: FAKES,
      SUI_GRAPHQL_URL: `${FAKES}/graphql`,
      WALRUS_PUBLISHER_URL: FAKES,
      WALRUS_AGGREGATOR_URL: FAKES,
      ELEVENLABS_BASE_URL: FAKES,
      ELEVENLABS_API_KEY: "test-key",
      DATABASE_URL: "pglite:memory",
      SESSION_SECRET: "e2e-secret-that-is-at-least-32-characters",
    },
  },
});
