// Times the first launch the way a player's Windows runs it: shaders go through Direct3D, on the processor instead of a video card.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { _electron } from "playwright";

const LIMIT = 240_000;

/** Seconds to the film, to the menu and to the camp, and every time the page stood still for longer than half a second. */
export async function timeLaunch(executablePath) {
  const userData = await mkdtemp(path.join(os.tmpdir(), "vastro-launch-"));
  const app = await _electron.launch({
    executablePath, chromiumSandbox: true, timeout: LIMIT,
    args: [`--user-data-dir=${userData}`, "--use-angle=d3d11-warp", "--ignore-gpu-blocklist"],
  });
  const pid = await app.evaluate(() => process.pid);
  const out = {};
  try {
    const page = await app.firstWindow({ timeout: LIMIT });
    await page.evaluate(() => {
      window.stood = [];
      let last = performance.now();
      setInterval(() => {
        const now = performance.now();
        if (now - last > 500) window.stood.push({ at: Math.round(last), ms: Math.round(now - last) });
        last = now;
      }, 20);
    });
    const at = async (name) => {
      out[name] = Math.round(await page.evaluate(() => performance.now()));
    };
    await page.locator(".intro video").waitFor({ timeout: LIMIT });
    await at("film");
    await page.keyboard.press("Escape");
    const start = page.getByRole("button", { name: "Выйти в рейс" });
    await start.waitFor({ timeout: LIMIT });
    await at("menu");
    await start.click({ force: true, timeout: LIMIT });
    await page.getByRole("button", { name: "Отправиться" }).click({ force: true, timeout: LIMIT });
    await page.locator(".hud").first().waitFor({ timeout: LIMIT });
    await page.locator(".veil").waitFor({ state: "detached", timeout: LIMIT });
    await at("camp");
    await delay(3000);
    out.stood = await page.evaluate(() => window.stood);
    out.renderer = await page.evaluate(() => {
      const gl = document.createElement("canvas").getContext("webgl2");
      return gl?.getParameter(gl.getExtension("WEBGL_debug_renderer_info").UNMASKED_RENDERER_WEBGL);
    });
  } finally {
    await app.evaluate(({ app: a }) => a.exit(0)).catch(() => undefined);
    await delay(1000);
    try { process.kill(pid, "SIGKILL"); } catch { /* It has already gone. */ }
    await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }).catch(() => undefined);
  }
  return out;
}
