import { defineConfig } from "vite";

export default defineConfig({
  root: "src",
  publicDir: "../public",
  // three.js is one 545 kB chunk, loaded after first paint.
  build: { outDir: "../dist", emptyOutDir: true, target: "es2022", chunkSizeWarningLimit: 600 },
});
