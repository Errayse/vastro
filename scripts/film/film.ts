import { loadModels } from "@/game/render/assets";
import { patchFog, shared } from "@/game/render/materials";
import { View } from "@/game/render/view";
import { makeRng } from "@/game/core/util";
import { INTRO } from "@/game/data/intro";
import { SPEAKERS } from "@/game/story";
import { overlayLogo } from "./logo";
import { SHOTS } from "./shots";
import { FPS, QUALITY } from "./stage";

/** One page plays one shot; `render.mjs` asks for its frames one by one, so the film does not depend on the speed of the machine. */
const id = new URLSearchParams(location.search).get("shot") ?? SHOTS[0].id;
const shot = SHOTS.find((s) => s.id === id);
if (!shot) throw new Error(`No shot ${id}`);

Math.random = makeRng(1234);
patchFog();
const gl = document.getElementById("gl") as HTMLCanvasElement;
const view = new View(gl, QUALITY);
view.gunScene.visible = false;
await loadModels(() => {});
const logo = id === "logo" ? await overlayLogo(innerWidth, innerHeight) : null;
shared.uTime.value = 40;
const frame = shot.make(view);

const out = document.createElement("canvas");
out.width = innerWidth;
out.height = innerHeight;
const ctx = out.getContext("2d") as CanvasRenderingContext2D;
let at = -1;

async function shoot(n: number, show = true) {
  while (at < n) {
    at++;
    const t = at / FPS;
    frame(t, Math.min(1, t / shot!.dur), 1 / FPS);
  }
  if (!show) return "";
  view.render(1 / FPS);
  ctx.drawImage(gl, 0, 0, out.width, out.height);
  logo?.(ctx, n / FPS);
  const blob = await new Promise<Blob | null>((r) => out.toBlob(r, "image/jpeg", 0.96));
  const b = new Uint8Array(await (blob as Blob).arrayBuffer());
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
// Lengths are rounded along the whole film, not shot by shot, so that the picture never drifts from the music.
let start = 0;
const list = SHOTS.map((s) => {
  const from = Math.round(start * FPS);
  const row = { id: s.id, start, dur: s.dur, frames: Math.round((start + s.dur) * FPS) - from };
  start += s.dur;
  return row;
});
Object.assign(window, { film: { shoot, list, captions: INTRO.map((c) => ({ ...c, name: c.who && SPEAKERS[c.who] })) } });
