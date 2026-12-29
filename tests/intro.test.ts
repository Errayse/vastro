import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INTRO, INTRO_FILM } from "../src/game/data/intro";
import { SPEAKERS } from "../src/game/story";

describe("opening film", () => {
  it("ships with the game", () => {
    expect(existsSync(`public${INTRO_FILM}`)).toBe(true);
  });

  it("shows one caption at a time, long enough to read", () => {
    INTRO.forEach((c, i) => {
      expect(c.from).toBeGreaterThanOrEqual(INTRO[i - 1]?.to ?? 0);
      expect(c.text.length / (c.to - c.from), c.text).toBeLessThan(20);
      if (c.who) expect(SPEAKERS[c.who]).toBeTruthy();
    });
  });
});
