import { fileURLToPath } from "node:url"

import { defineConfig } from "vitest/config"

// Tests contra un Redis real: `pnpm test:integration` (ver compose.test.yaml).
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
      "server-only": fileURLToPath(new URL("./test/empty.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["**/*.integration.test.ts"],
    exclude: ["node_modules/**", ".next/**"],
    setupFiles: ["./test/setup.ts", "./test/integration-setup.ts"],
    restoreMocks: true,
    // Comparten una sola base: un archivo a la vez.
    fileParallelism: false,
    testTimeout: 20_000,
  },
})
