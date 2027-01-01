import { describe, expect, it } from "vitest";
import { named } from "../src/game/render/overlay";

describe("names of the quiet markers", () => {
  it("names only the one closest to the crosshair", () => {
    expect(named([{ off: 90, dist: 5 }, { off: 40, dist: 30 }, { off: 60, dist: 12 }], 160)).toBe(1);
  });
  it("falls back to the one within arm's reach, and to none", () => {
    expect(named([{ off: 400, dist: 6 }, { off: 300, dist: 4 }, { off: 200, dist: 20 }], 160)).toBe(1);
    expect(named([{ off: 400, dist: 16 }], 160)).toBe(-1);
    expect(named([], 160)).toBe(-1);
  });
});
