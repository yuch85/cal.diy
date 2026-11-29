import path from "path";

import { defineConfig } from "vitest/config";

// Course-UI smoke tests: jsdom render with the trpc client mocked.
export default defineConfig({
  esbuild: { jsx: "automatic" },
  resolve: {
    alias: {
      "~": path.resolve(__dirname, "modules"),
      app: path.resolve(__dirname, "app"),
    },
  },
  test: {
    environment: "jsdom",
    include: ["modules/course/**/*.test.tsx"],
  },
});
