import { beforeEach, describe, expect, it } from "vitest";
import { BINDS, canBind, keyOf, label, rebind, soundLayout, standsFor, walkKeys, type Layout } from "../src/game/data/binds";
import { loadProfile } from "../src/game/data/meta";

const all = (l: Layout) => BINDS.map((b) => keyOf(l, b.id));

describe("key layout", () => {
  it("trades places with the action that held the key", () => {
    const l = rebind({}, "use", "KeyE");
    expect([label(l, "use"), label(l, "spell2")]).toEqual(["E", "F"]);
    expect(standsFor(l, "KeyE")).toBe("KeyF");
    expect(standsFor(l, "KeyW")).toBe("KeyW");
  });

  it("never loses an action or gives one key two jobs, and comes back to standard", () => {
    const codes = ["KeyE", "Mouse4", "Mouse0", "Space", "KeyT", "KeyW", "ShiftLeft"];
    let l: Layout = {};
    for (let i = 0; i < 300; i++) {
      const b = BINDS[(i * 7) % BINDS.length];
      const code = codes[(i * 5 + (i >> 3)) % codes.length];
      l = rebind(l, b.id, code);
      expect(keyOf(l, b.id)).toBe(code);
      expect(new Set(all(l)).size).toBe(BINDS.length);
      expect(soundLayout(l)).toEqual(l);
    }
    for (const b of BINDS) l = rebind(l, b.id, b.key);
    expect(all(l)).toEqual(BINDS.map((b) => b.key));
  });

  it("keeps Esc and the card digits free, and Ctrl in a browser", () => {
    for (const c of ["Escape", "Digit1", "Digit4", "F5", "AltLeft", "MetaLeft", "constructor"]) expect(canBind(c, true)).toBe(false);
    expect(canBind("ControlLeft", false)).toBe(false);
    expect(canBind("ControlLeft", true)).toBe(true);
  });

  it("names the walking keys", () => {
    expect(walkKeys({})).toBe("WASD");
    expect(walkKeys(rebind({}, "up", "ArrowUp"))).toBe("↑ASD");
    expect(walkKeys(rebind({}, "up", "Numpad8"))).toBe("Num 8, A, S, D");
  });
});

describe("a saved layout", () => {
  let disk: Record<string, string> = {};
  beforeEach(() => {
    disk = {};
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => disk[k] ?? null, setItem: (k: string, v: string) => { disk[k] = v; } } });
  });
  const load = (settings: object) => {
    disk["vastro.profile"] = JSON.stringify({ v: 1, settings });
    return loadProfile().settings;
  };

  it("gives old profiles the standard keys and keeps their settings", () => {
    expect(load({ sensitivity: 2 })).toMatchObject({ sensitivity: 2, keys: {}, aim: "cream", aimSize: 1, numbers: true, hud: 1 });
  });
  it("loads a sound layout and drops a broken one", () => {
    const l = rebind({}, "jump", "Mouse4");
    expect(load({ keys: l }).keys).toEqual(l);
    expect(load({ keys: { KeyW: "KeyF" }, aim: "toString" })).toMatchObject({ keys: {}, aim: "cream" });
  });
});
