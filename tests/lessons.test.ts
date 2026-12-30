import { describe, expect, it } from "vitest";
import { rebind } from "../src/game/data/binds";
import { Lessons, type Act } from "../src/game/player/lessons";

const wait = (l: Lessons, seconds: number, camp = false) => {
  let last = l.next(0, camp, {}, "gunner");
  for (let t = 0; t < seconds; t += 0.1) last = l.next(0.1, camp, {}, "gunner");
  return last;
};

describe("hints of the first run", () => {
  it("stays until the player does it, praises, then goes on", () => {
    const l = new Lessons();
    const first = wait(l, 10);
    expect(first).toMatchObject({ keys: ["WASD"], done: false });
    l.did("move");
    expect(l.next(0.1, false, {}, "gunner")).toMatchObject({ text: first?.text, done: true });
    expect(wait(l, 1.5)).toMatchObject({ keys: ["Пробел"], done: false });
  });

  it("never teaches what the player has already done", () => {
    const l = new Lessons();
    l.next(0, false, {}, "gunner");
    l.did("leap");
    l.did("dash");
    l.did("move");
    expect(wait(l, 1.5)?.text).toContain("Выхлопом");
  });

  it("lets a lesson go after the second try, but keeps the beacon", () => {
    const l = new Lessons();
    const seen: string[] = [];
    for (let t = 0; t < 900; t++) {
      const now = l.next(1, false, {}, "gunner")?.text ?? "";
      if (seen.at(-1) !== now) seen.push(now);
    }
    expect(seen.at(-1)).toContain("маяк");
    l.did("beacon");
    for (let t = 0; t < 900; t++) l.next(1, false, {}, "gunner");
    expect(l.next(1, false, {}, "gunner")).toBeNull();
  });

  it("leaves beacons, foes and the map for the island", () => {
    const l = new Lessons();
    for (const a of ["move", "leap", "dash", "trick", "slide", "aim", "spell"] satisfies Act[]) l.did(a);
    expect(l.next(0.1, true, {}, "gunner")).toBeNull();
    expect(l.next(0.1, false, {}, "gunner")?.text).toContain("маяк");
  });

  it("names the keys the player chose", () => {
    const l = new Lessons();
    for (const a of ["move", "leap"] satisfies Act[]) l.did(a);
    expect(l.next(0, false, rebind({}, "dash", "KeyP"), "gunner")?.keys).toEqual(["P"]);
  });

  it("teaches the trick of the hero in play", () => {
    const l = new Lessons();
    for (const a of ["move", "leap", "dash"] satisfies Act[]) l.did(a);
    expect(l.next(0, false, {}, "stoker")?.text).toContain("Заслонку");
    expect(l.next(0, false, {}, "runner")?.text).toContain("Перо");
  });
});
