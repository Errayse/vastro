import { describe, expect, it } from "vitest";
import { Stalls, type Work } from "../src/game/core/stalls";

const work = (p: Partial<Work> = {}): Work => ({ host: 1, rules: 1, draw: 2, shaders: 0, textures: 0, shapes: 0, ...p });
/** Frames of 16 ms from `at`; answers when the next one begins. */
const smooth = (s: Stalls, at: number, n: number) => {
  for (let i = 0; i < n; i++, at += 16) {
    s.begin(at, () => "");
    s.end(at, work(), false);
  }
  return at;
};

describe("record of pauses", () => {
  it("keeps a frame that stands out, with what was built in it and what came before", () => {
    const s = new Stalls();
    const at = smooth(s, 1000, 60);
    s.begin(at, () => "");
    s.note("boom", at + 1);
    s.end(at, work({ draw: 180, shaders: 3 }), false);
    s.begin(at + 200, () => "сады");
    expect(s.list).toHaveLength(1);
    expect(s.list[0]).toMatchObject({ gap: 200, place: "сады", load: false, work: { shaders: 3 } });
    expect(s.report({ Видеокарта: "GTX" })).toMatch(/Видеокарта: GTX[\s\S]*Подвисаний: 1[\s\S]*новых шейдеров 3[\s\S]*boom \(199 мс назад\)/);
  });
  it("does not blame an even slow picture, a new place or a hidden window", () => {
    const s = new Stalls();
    let at = 0;
    for (let i = 0; i < 200; i++, at += 16 + Math.min(i, 44)) {
      s.begin(at, () => "");
      s.end(at, work(), false);
    }
    expect(s.list).toHaveLength(0);
    s.begin(at, () => "");
    s.end(at, work(), true);
    s.begin(at + 1500, () => "");
    expect(s.list).toHaveLength(1);
    expect(s.count).toBe(0);
    s.end(at + 1500, work(), false);
    s.skip();
    s.begin(at + 60000, () => "");
    expect(s.list).toHaveLength(1);
  });
});
