import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { exclude: [".claude/**", "**/node_modules/**", "**/dist/**", "**/.next/**", "e2e/**"] }
});
