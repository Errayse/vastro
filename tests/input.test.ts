import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { rebind } from "../src/game/data/binds";
import { Input } from "../src/game/player/input";

type Handler = (e: object) => void;
let on: Record<string, Handler> = {};
beforeEach(() => {
  on = {};
  const page = { addEventListener: (t: string, f: Handler) => { on[t] = f; }, removeEventListener: () => {}, pointerLockElement: null };
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", page);
  vi.stubGlobal("HTMLInputElement", class {});
});
afterEach(() => vi.unstubAllGlobals());

const click = (button: number) => on.mousedown({ button, preventDefault: () => {} });

it("lets a mouse button work an open window without firing or taking page clicks", () => {
  const input = new Input({} as HTMLElement);
  input.setLayout(rebind(rebind({}, "reload", "Mouse4"), "use", "Mouse0"));
  click(4);
  expect([input.hit("reroll"), input.hit("reload"), input.down("reroll")]).toEqual([true, false, false]);
  input.endFrame();
  click(0);
  click(2);
  expect([input.hit("use"), input.hit("trick")]).toEqual([false, false]);
  input.locked = true;
  click(4);
  click(0);
  expect([input.down("reload"), input.down("use")]).toEqual([true, true]);
});
