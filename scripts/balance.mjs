// Plays whole runs without a picture, drafts builds and writes docs/balance.md: npm run balance
import { createServer } from "vite";

const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", logLevel: "error", optimizeDeps: { noDiscovery: true } });
try {
  const { main } = await vite.ssrLoadModule("/scripts/balance/table.ts");
  process.exitCode = main(process.argv.slice(2));
} finally {
  await vite.close();
}
