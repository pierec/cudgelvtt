import { svelte } from "@sveltejs/vite-plugin-svelte";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

export default defineConfig(({ mode }) => ({
  plugins: [svelte()],
  base: "/static/",
  define: {
    __CUDGEL_VERSION__: JSON.stringify(loadEnv(mode, ".", "CUDGEL_").CUDGEL_VERSION || "dev"),
  },
  build: {
    outDir: "../out/client",
    emptyOutDir: true,
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        landing: "src/entries/landing.ts",
        join: "src/entries/join.ts",
        board: "src/entries/board.ts",
        look: "src/look/look.css",
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "shared.js",
        assetFileNames: "[name].[ext]",
      },
    },
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    passWithNoTests: true,
  },
}));
