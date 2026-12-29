// Plays through menu, solo run and closing: node desktop/smoke.mjs [path to a packaged executable]
// Environment: SMOKE_OUT (screenshots folder), SMOKE_GPU=1 (use the real video card).
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright";
import { timeLaunch } from "./launch.mjs";

const LOAD_TIMEOUT = 240_000;
const STEP_TIMEOUT = 120_000;
const CLOSE_TIMEOUT = 30_000;
// CI machines have no video card. Only this test ever turns software rendering on.
const SOFTWARE_RENDERING = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];

const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const executable = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
const out = path.resolve(process.env.SMOKE_OUT || here("./dist/smoke"));
const userData = await mkdtemp(path.join(os.tmpdir(), "vastro-smoke-"));
const pageErrors = [];

function check(condition, message) {
  if (!condition) throw new Error(message);
  console.log(`ok    ${message}`);
}

async function listRooms(page) {
  try {
    return await page.evaluate(async () => {
      const response = await fetch("/api/rooms", { cache: "no-store" });
      return { status: response.status, body: await response.json() };
    });
  } catch (error) {
    return { status: 0, body: String(error) };
  }
}

/** Hosts a crew on this computer and joins it by its code over the network address. */
function tryCrew(page) {
  return page.evaluate(async () => {
    const { crew } = window.vastroPc;
    let state = null;
    const stop = crew.onChange((next) => (state = next));
    const { id } = await crew.host();
    const made = await fetch(`/crew/${id}/api/rooms`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ meta: { name: "Smoke", isPublic: true, players: 1, stage: 0, inRun: false } }),
    });
    const { codes } = state;
    const joined = codes.lan ? await crew.join(codes.lan) : null;
    const nearby = await crew.nearby();
    for (let i = 0; i < 150 && state.internet === "checking"; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    const { internet } = state;
    await crew.close();
    stop();
    return { created: made.status, joined, nearby: Array.isArray(nearby), networks: codes.other.map(({ network }) => network), internet, closed: state === null };
  });
}

async function play(app) {
  const page = await app.firstWindow({ timeout: LOAD_TIMEOUT });
  page.on("pageerror", (error) => pageErrors.push(error.stack ?? String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") console.log(`page  ${message.text()}`);
  });
  try {
    const start = page.getByRole("button", { name: "Выйти в рейс" });
    const film = page.locator(".intro video");
    await film.waitFor({ timeout: LOAD_TIMEOUT });
    await page.waitForFunction(() => (document.querySelector(".intro video")?.currentTime ?? 0) > 1, undefined, { timeout: STEP_TIMEOUT });
    check(true, "the opening film plays by itself at the first launch");
    await page.screenshot({ path: path.join(out, "intro.png"), timeout: STEP_TIMEOUT });
    await page.keyboard.press("Escape");
    await start.waitFor({ timeout: LOAD_TIMEOUT });
    check((await page.locator("h1").first().innerText()).trim() === "Вастро", "main menu is on screen");
    check(new URL(page.url()).host === "vastro", `page address is ${page.url()}`);
    await page.screenshot({ path: path.join(out, "menu.png"), timeout: STEP_TIMEOUT });

    const bridge = await page.evaluate(async () => ({
      keys: Object.keys(window.vastroPc ?? {}).sort(),
      site: window.vastroPc?.site,
      version: window.vastroPc?.version,
      fullscreen: await window.vastroPc?.isFullscreen(),
      node: typeof window.require !== "undefined" || typeof window.process !== "undefined",
    }));
    const expected = ["crew", "isFullscreen", "onFullscreen", "quit", "setFullscreen", "site", "version"];
    check(bridge.keys.join() === expected.join(), "window.vastroPc has every member");
    check(/^\d+\.\d+\.\d+/.test(bridge.version) && URL.canParse(bridge.site), `version ${bridge.version}, site ${bridge.site}`);
    check(bridge.fullscreen === true, "the first launch is fullscreen");
    check(!bridge.node, "the page has no access to Node");

    const renderer = await page.evaluate(() => {
      const gl = document.createElement("canvas").getContext("webgl2");
      const info = gl?.getExtension("WEBGL_debug_renderer_info");
      return gl && (info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "unknown renderer");
    });
    check(renderer !== null, `WebGL 2 works: ${renderer}`);

    const rooms = await listRooms(page);
    if (rooms.status === 200) check(Array.isArray(rooms.body.rooms), "GET /api/rooms returns a list of rooms");
    else console.warn(`warn  rooms are not reachable: ${rooms.status} ${JSON.stringify(rooms.body)}`);

    const crew = await tryCrew(page);
    console.log(`crew  ${JSON.stringify(crew)}`);
    check(crew.created === 200 && crew.nearby && crew.closed, "a crew opens and closes on this computer");
    check(crew.joined === null || crew.joined.ok, "the crew answers to its invite code");
    check(["open", "cgnat", "no-upnp"].includes(crew.internet), `the router was asked: ${crew.internet}`);

    // Software rendering starves the page, so clicks skip Playwright's wait for a still element.
    await start.click({ force: true, timeout: STEP_TIMEOUT });
    await page.getByRole("button", { name: "Отправиться" }).click({ force: true, timeout: STEP_TIMEOUT });
    await page.locator(".hud").first().waitFor({ timeout: LOAD_TIMEOUT });
    check(true, "a solo run starts and shows the HUD");
    await delay(5000);
    await page.screenshot({ path: path.join(out, "run.png"), timeout: STEP_TIMEOUT });
  } catch (error) {
    await page.screenshot({ path: path.join(out, "failure.png"), timeout: STEP_TIMEOUT }).catch(() => undefined);
    throw error;
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function closeDuringRun(app, pid) {
  await app.evaluate(({ BrowserWindow }) => {
    setImmediate(() => BrowserWindow.getAllWindows()[0].close());
  });
  const deadline = Date.now() + CLOSE_TIMEOUT;
  while (isAlive(pid) && Date.now() < deadline) await delay(250);
  check(!isAlive(pid), "the window closes during a run and the game exits");
}

await mkdir(out, { recursive: true });
if (executable && process.platform === "win32") {
  await timeLaunch(executable).then((t) => console.log(`launch ${JSON.stringify(t)}`), (error) => console.warn(`warn  the launch was not timed: ${error}`));
}
const software = process.env.SMOKE_GPU ? [] : SOFTWARE_RENDERING;
const app = await _electron.launch({
  executablePath: executable,
  args: [...(executable ? [] : [here("./main.mjs")]), `--user-data-dir=${userData}`, ...software],
  // Playwright turns the sandbox off unless told otherwise, and players run with it on.
  chromiumSandbox: true,
  timeout: LOAD_TIMEOUT,
});
if (process.env.SMOKE_VERBOSE) app.process().stderr?.pipe(process.stderr);
// On Windows app.process() is the shell that Playwright starts the game through.
const pid = await app.evaluate(() => process.pid);
let failed = false;
try {
  await play(app);
  await closeDuringRun(app, pid);
  check(pageErrors.length === 0, "no uncaught page errors");
  console.log(`Smoke test passed. Screenshots: ${out}`);
} catch (error) {
  failed = true;
  console.error(`FAIL  ${error instanceof Error ? error.message : error}`);
  for (const text of pageErrors) console.error(`page error: ${text}`);
  if (isAlive(pid)) process.kill(pid, "SIGKILL");
}
await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }).catch(() => undefined);
process.exit(failed ? 1 : 0);
