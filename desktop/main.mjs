import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, screen, session, shell } from "electron";
import pkg from "../package.json" with { type: "json" };
import { createCrews } from "./crew/crew.mjs";
import { APP_HOST, APP_SCHEME, APP_URL, createProtocol } from "./protocol.mjs";

const TITLE = "Вастро";
const BACKGROUND = "#0b1020";
const SITE = new URL(process.env.VASTRO_SITE || "https://vastro.apps.grok.bot").origin;
const CLIENT = path.join(import.meta.dirname, "dist", "client");
const PERMISSIONS = new Set(["pointerLock", "fullscreen", "clipboard-sanitized-write"]);
const MIN_SIZE = { width: 960, height: 540 };
const DEFAULT_SIZE = { width: 1280, height: 720 };
const GPU_CRASH_LIMIT = 2;
const GPU_CRASH_WINDOW = 120_000;

/** @type {BrowserWindow | null} */
let win = null;
let problemShown = false;
let gpuCrashes = [];

const crews = createCrews({
  onChange: (state) => {
    if (win && !win.webContents.isDestroyed()) win.webContents.send("vastro:crew", state);
  },
});
const rooms = createProtocol({ root: CLIENT, site: SITE, fetchSite: (url, init) => net.fetch(url, init), crewDoor: crews.door });

function isAppUrl(value) {
  const url = URL.parse(value);
  return url !== null && url.protocol === `${APP_SCHEME}:` && url.host === APP_HOST;
}

function openSiteLink(value) {
  const url = URL.parse(value);
  if (url?.protocol === "https:" && url.origin === SITE) void shell.openExternal(url.href);
}

const windowFile = () => path.join(app.getPath("userData"), "window.json");

function readWindowState() {
  const state = { fullscreen: true, maximized: false, bounds: null };
  try {
    const saved = JSON.parse(readFileSync(windowFile(), "utf8"));
    state.fullscreen = saved.fullscreen !== false;
    state.maximized = saved.maximized === true;
    const { x, y, width, height } = saved.bounds ?? {};
    if ([x, y, width, height].every(Number.isInteger)) state.bounds = { x, y, width, height };
  } catch {
    return state;
  }
  if (state.bounds && !isReachable(state.bounds)) state.bounds = null;
  return state;
}

/** A monitor may have been unplugged since the last launch. */
function isReachable({ x, y, width, height }) {
  return screen.getAllDisplays().some(({ workArea: area }) => {
    const overlapX = Math.min(x + width, area.x + area.width) - Math.max(x, area.x);
    const overlapY = Math.min(y + height, area.y + area.height) - Math.max(y, area.y);
    return overlapX >= 200 && overlapY >= 100;
  });
}

function saveWindowState(target) {
  const state = {
    fullscreen: target.isFullScreen(),
    maximized: target.isMaximized(),
    bounds: target.getNormalBounds(),
  };
  try {
    mkdirSync(path.dirname(windowFile()), { recursive: true });
    writeFileSync(windowFile(), JSON.stringify(state));
  } catch (error) {
    console.warn("window state was not saved:", error);
  }
}

function relaunch() {
  // The portable build runs from a temporary folder that its launcher deletes on exit.
  const portable = process.env.PORTABLE_EXECUTABLE_FILE;
  app.relaunch(portable ? { execPath: portable } : undefined);
  app.exit(0);
}

async function showProblem(message, detail) {
  if (problemShown) return;
  problemShown = true;
  const options = {
    type: "error",
    title: TITLE,
    message,
    detail,
    buttons: ["Перезапустить игру", "Закрыть"],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  };
  const { response } = await (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
  if (response === 0) relaunch();
  else app.exit(0);
}

async function checkWebGl(contents) {
  const ok = await contents.executeJavaScript(`(() => {
    const gl = document.createElement("canvas").getContext("webgl2");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return gl !== null;
  })()`);
  if (ok) return;
  await showProblem(
    "Видеокарта не дала игре доступ к WebGL 2",
    "Обнови драйвер видеокарты с сайта NVIDIA, AMD или Intel и перезапусти игру. На компьютерах без видеокарты и на удалённом рабочем столе игра может не запуститься.",
  );
}

function guardContents(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    openSiteLink(url);
    return { action: "deny" };
  });
  const guard = (event) => {
    if (isAppUrl(event.url)) return;
    event.preventDefault();
    openSiteLink(event.url);
  };
  contents.on("will-frame-navigate", guard);
  contents.on("will-redirect", guard);
  // The game asks to confirm leaving a run. Electron shows no such question and just keeps the
  // window open, so the request to stay is ignored.
  contents.on("will-prevent-unload", (event) => event.preventDefault());
}

function handleKeys(event, input) {
  if (input.type !== "keyDown") return;
  if (input.key === "F11" || (input.alt && input.key === "Enter")) {
    event.preventDefault();
    if (!input.isAutoRepeat) win?.setFullScreen(!win.isFullScreen());
  } else if (input.key === "F12" && !app.isPackaged) {
    win?.webContents.toggleDevTools();
  }
}

function createWindow() {
  const state = readWindowState();
  win = new BrowserWindow({
    ...DEFAULT_SIZE,
    ...state.bounds,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    title: TITLE,
    backgroundColor: BACKGROUND,
    fullscreen: state.fullscreen,
    show: false,
    // On Windows the packaged exe carries an icon with every size.
    ...(process.platform === "win32" && app.isPackaged ? {} : { icon: path.join(import.meta.dirname, "icon.png") }),
    webPreferences: {
      preload: path.join(import.meta.dirname, "preload.cjs"),
      additionalArguments: [`--vastro-site=${SITE}`, `--vastro-version=${pkg.version}`],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: !app.isPackaged,
      spellcheck: false,
      // The player may be hosting the run for friends while the window is in the background.
      backgroundThrottling: false,
    },
  });

  const current = win;
  const { webContents } = current;
  const reportFullscreen = () => {
    webContents.send("vastro:fullscreen", current.isFullScreen());
    saveWindowState(current);
  };
  guardContents(webContents);
  webContents.on("before-input-event", handleKeys);
  webContents.on("did-finish-load", () => void checkWebGl(webContents).catch((error) => console.warn(error)));
  // A page that starts over knows nothing of the crew it hosted before.
  webContents.on("did-navigate", () => crews.close());
  webContents.on("render-process-gone", (_event, { reason }) => {
    crews.close();
    if (reason === "clean-exit") return;
    void showProblem("Игра неожиданно остановилась", `Перезапусти её. Если это повторяется, обнови драйвер видеокарты. Причина: ${reason}.`);
  });
  current.once("ready-to-show", () => {
    if (state.maximized && !state.fullscreen) current.maximize();
    current.show();
  });
  current.on("enter-full-screen", reportFullscreen);
  current.on("leave-full-screen", reportFullscreen);
  current.on("close", () => {
    saveWindowState(current);
    session.defaultSession.flushStorageData();
  });
  current.on("closed", () => {
    win = null;
  });
  void current.loadURL(APP_URL);
}

function registerBridge() {
  const fromGame = (event) => event.senderFrame !== null && isAppUrl(event.senderFrame.url);
  ipcMain.on("vastro:quit", (event) => {
    if (fromGame(event)) win?.close();
  });
  ipcMain.on("vastro:set-fullscreen", (event, on) => {
    if (fromGame(event)) win?.setFullScreen(on === true);
  });
  ipcMain.handle("vastro:is-fullscreen", (event) => fromGame(event) && win !== null && win.isFullScreen());
  const answer = (channel, action) =>
    ipcMain.handle(channel, (event, ...args) => {
      if (!fromGame(event)) throw new Error("not the game");
      return action(...args);
    });
  answer("vastro:crew-host", () => crews.host());
  answer("vastro:crew-close", () => crews.close());
  answer("vastro:crew-join", (code) => crews.join(code));
  answer("vastro:crew-nearby", () => crews.nearby());
}

function start() {
  if (!existsSync(path.join(CLIENT, "index.html"))) {
    dialog.showErrorBox(TITLE, "Клиент игры не собран. Выполни npm run pc:client.");
    app.exit(1);
    return;
  }
  protocol.handle(APP_SCHEME, (request) => rooms.handle(request));
  session.defaultSession.setPermissionRequestHandler((_contents, permission, allow) => allow(PERMISSIONS.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_contents, permission) => PERMISSIONS.has(permission));
  registerBridge();
  createWindow();
}

// The name goes into the User-Agent header, which must stay ASCII.
app.setName("Vastro");
app.setAppUserModelId("bot.grok.vastro");
// A Latin folder name, the same for the installed and the portable build.
app.setPath(
  "userData",
  app.commandLine.getSwitchValue("user-data-dir") || path.join(app.getPath("appData"), app.isPackaged ? "Vastro" : "Vastro-dev"),
);
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } },
]);
// Otherwise players offer each other names that only multicast DNS resolves, which Radmin VPN and
// many home networks do not carry, and a direct connection inside the network fails.
app.commandLine.appendSwitch("disable-features", "WebRtcHideLocalIpsWithMdns");
// Laptops otherwise run the game on the integrated GPU.
app.commandLine.appendSwitch("force_high_performance_gpu");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
// Without this one driver reset blocks WebGL for the page until the next launch.
app.disableDomainBlockingFor3DAPIs();
// The default menu is what binds Ctrl+R, Ctrl+W, zoom and the developer tools. The keys themselves
// must still reach the page: W and R are game controls and may be pressed together with Ctrl.
Menu.setApplicationMenu(null);

if (app.requestSingleInstanceLock()) {
  app.on("second-instance", () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  app.on("child-process-gone", (_event, { type, reason }) => {
    if (type !== "GPU" || reason === "clean-exit" || !win) return;
    const now = Date.now();
    gpuCrashes = [...gpuCrashes.filter((time) => now - time < GPU_CRASH_WINDOW), now];
    if (gpuCrashes.length < GPU_CRASH_LIMIT) return;
    void showProblem(
      "Видеокарта перестала отвечать",
      "Драйвер видеокарты несколько раз подряд завершился с ошибкой. Обнови его с сайта NVIDIA, AMD или Intel, закрой другие тяжёлые программы и перезапусти игру.",
    );
  });
  app.on("window-all-closed", () => {
    void rooms.settle(300, 3000).then(() => crews.stop(5000)).then(() => app.quit());
  });
  void app.whenReady().then(start);
} else {
  app.quit();
}
