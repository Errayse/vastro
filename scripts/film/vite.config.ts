import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: here("."),
  publicDir: here("../../public"),
  resolve: { alias: { "@": here("../../src") } },
  build: { outDir: process.env.FILM_DIST, emptyOutDir: true, target: "esnext", chunkSizeWarningLimit: 4000 },
});
