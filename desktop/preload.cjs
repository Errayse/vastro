const { contextBridge, ipcRenderer } = require("electron");

function argument(name) {
  const prefix = `--${name}=`;
  return process.argv.find((value) => value.startsWith(prefix))?.slice(prefix.length) ?? "";
}

function subscribe(channel, cb) {
  const listener = (_event, value) => cb(value);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

contextBridge.exposeInMainWorld("vastroPc", {
  site: argument("vastro-site"),
  version: argument("vastro-version"),
  quit: () => ipcRenderer.send("vastro:quit"),
  setFullscreen: (on) => ipcRenderer.send("vastro:set-fullscreen", on === true),
  isFullscreen: () => ipcRenderer.invoke("vastro:is-fullscreen"),
  onFullscreen: (cb) => subscribe("vastro:fullscreen", cb),
  crew: {
    host: () => ipcRenderer.invoke("vastro:crew-host"),
    close: () => ipcRenderer.invoke("vastro:crew-close"),
    onChange: (cb) => subscribe("vastro:crew", cb),
    join: (code) => ipcRenderer.invoke("vastro:crew-join", String(code)),
    nearby: () => ipcRenderer.invoke("vastro:crew-nearby"),
  },
});
