import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: here("."),
  publicDir: here("../public"),
  resolve: { alias: { "@": here("../src") } },
  build: {
    outDir: here("./dist/client"),
    emptyOutDir: true,
    // Only Electron's own Chromium ever runs this bundle.
    target: "esnext",
    sourcemap: false,
    chunkSizeWarningLimit: 4000,
  },
});
