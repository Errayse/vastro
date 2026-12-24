const { contextBridge, ipcRenderer } = require("electron");

function argument(name) {
  const prefix = `--${name}=`;
  return process.argv.find((value) => value.startsWith(prefix))?.slice(prefix.length) ?? "";
}

contextBridge.exposeInMainWorld("vastroPc", {
  site: argument("vastro-site"),
  version: argument("vastro-version"),
  quit: () => ipcRenderer.send("vastro:quit"),
  setFullscreen: (on) => ipcRenderer.send("vastro:set-fullscreen", on === true),
  isFullscreen: () => ipcRenderer.invoke("vastro:is-fullscreen"),
  onFullscreen: (cb) => {
    const listener = (_event, on) => cb(on);
    ipcRenderer.on("vastro:fullscreen", listener);
    return () => {
      ipcRenderer.removeListener("vastro:fullscreen", listener);
    };
  },
});
