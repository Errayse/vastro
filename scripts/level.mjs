// Checks level descriptions and draws their maps: npm run level -- <id> [seeds]
import { createServer } from "vite";

const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "error", optimizeDeps: { noDiscovery: true } });
try {
  const { main } = await vite.ssrLoadModule("/scripts/level/check.ts");
  process.exitCode = main(process.argv.slice(2));
} finally {
  await vite.close();
}
