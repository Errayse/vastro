import { describe, expect, it } from "vitest";
import { grown, Tally } from "../src/game/player/tally";

const at = (x: number) => ({ x, y: 0, z: 0 });

describe("mastery of a run", () => {
  it("names only the weapons that went up a level", () => {
    expect(grown({ smg: 10, bow: 15 }, { smg: 61, bow: 20, rail: 3 })).toEqual([{ id: "smg", level: 2 }]);
  });
});

describe("damage of a run by its source", () => {
  it("sums by source, the strongest first", () => {
    const t = new Tally();
    t.add("smg", 40);
    t.add("fire", 100);
    t.add("smg", 80.4);
    t.add("none", 0);
    expect(t.read()).toEqual([{ by: "smg", dmg: 120 }, { by: "fire", dmg: 100 }]);
  });

  it("gives a blast back to the weapon that set it off", () => {
    const t = new Tally();
    t.blast("launcher", "fire", at(0), 5, 10);
    t.told("fire", at(4), 50, 10.1);
    t.told("fire", at(30), 7, 10.1); // another fire, far away
    t.told("frost", at(1), 9, 10.1); // not its element
    t.told("fire", at(1), 11, 12); // too late
    expect(t.read()).toEqual([{ by: "launcher", dmg: 50 }, { by: "fire", dmg: 18 }, { by: "frost", dmg: 9 }]);
  });
});
