import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [svelte()],
  build: {
    outDir: "../out/client",
    emptyOutDir: true,
    cssCodeSplit: false,
    rollupOptions: {
      input: {
        landing: "src/entries/landing.ts",
        join: "src/entries/join.ts",
        board: "src/entries/board.ts",
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "shared.js",
        assetFileNames: "board.[ext]",
      },
    },
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    passWithNoTests: true,
  },
});
