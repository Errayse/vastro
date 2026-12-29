import { describe, expect, it } from "vitest";
import type { Game } from "../src/game/game";
import { IslandView } from "../src/game/player/island";

describe("a road underfoot", () => {
  it("never adds up over frames, even when nobody resets the body", () => {
    const body = { grounded: true, footing: 1, haste: 1, p: { x: 0, y: 0, z: 0 } };
    let road = true;
    const game = { view: { scene: { add() {} } }, world: { rule: null, onTrail: () => road }, body };
    const isle = new IslandView(game as unknown as Game);
    for (let i = 0; i < 1200; i++) isle.update(1 / 60);
    expect(body.footing).toBeCloseTo(1.3, 2);
    expect(body.haste).toBe(1);
    road = false;
    for (let i = 0; i < 1200; i++) isle.update(1 / 60);
    expect(body.footing).toBeCloseTo(1, 2);
  });
});
