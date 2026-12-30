import * as THREE from "three";
import { expect, test } from "vitest";
import { Spring } from "../src/game/core/spring";
import { WEAPONS, type WeaponId } from "../src/game/data/weapons";
import { Recoil } from "../src/game/player/recoil";
import { slowed, steadied, zoomed } from "../src/game/render/aim";
import { cooled, settle, struckHeat } from "../src/game/render/actors";
import { BEATS, blowAt, FENCES, HOLDS } from "../src/game/render/holds";
import { Wobble } from "../src/game/render/wobble";

const IDS = Object.keys(WEAPONS) as WeaponId[];

test("recoil climbs under fire, stays within its limit and comes back", () => {
  const r = new Recoil();
  const gun = WEAPONS.smg;
  let top = 0;
  for (let i = 0; i < 600; i++) {
    if (i % 5 === 0) r.shot(gun);
    r.update(1 / 60);
    top = Math.max(top, r.y);
  }
  expect(top).toBeGreaterThan(0.01);
  expect(top).toBeLessThan(0.09);
  for (let i = 0; i < 120; i++) r.update(1 / 60);
  expect(Math.hypot(r.x, r.y)).toBeLessThan(0.001);
});

test("a steady sight leaves less of the recoil", () => {
  const peak = (hold: number) => {
    const r = new Recoil();
    for (let i = 0; i < 60; i++) {
      if (i % 6 === 0) r.shot(WEAPONS.smg, hold);
      r.update(1 / 60);
    }
    return r.y;
  };
  expect(peak(0.72 * 0.6)).toBeLessThan(peak(0.72));
  expect(peak(0.72)).toBeLessThan(peak(1));
});

test("pulling the mouse down eats the climb before it moves the look", () => {
  const r = new Recoil();
  r.shot(WEAPONS.shotgun);
  for (let i = 0; i < 4; i++) r.update(1 / 60);
  const before = r.y;
  const left = r.absorb(-0.001);
  expect(left).toBeCloseTo(0, 6);
  expect(r.y).toBeCloseTo(before - 0.001, 6);
  expect(r.absorb(0.02)).toBe(0.02);
  expect(r.absorb(-1)).toBeLessThan(-0.9);
});

test("springs survive a long frame", () => {
  const s = new Spring(300, 15);
  s.v = 8;
  for (let i = 0; i < 40; i++) expect(Math.abs(s.update(0.1))).toBeLessThan(2);
  expect(Math.abs(s.x)).toBeLessThan(0.01);
  const p = { x: 0, z: 0, vx: 9, vz: -9 };
  for (let i = 0; i < 40; i++) settle(p, 0.2);
  expect(Math.hypot(p.x, p.z)).toBeLessThan(0.01);
});

test("aiming narrows the view, slows the mouse and steadies the hand", () => {
  for (const eye of ["iron", "window", "scope"] as const) {
    expect(zoomed(95, { k: 0, eye })).toBe(95);
    expect(zoomed(95, { k: 1, eye })).toBeLessThan(95);
    expect(slowed(1, { k: 1, eye })).toBeLessThan(1);
    expect(steadied({ k: 1, eye })).toBeLessThan(0.5);
  }
  expect(zoomed(95, { k: 1, eye: "scope" })).toBeLessThan(zoomed(95, { k: 1, eye: "window" }));
});

test("every weapon has a place for the hands, every blade its own series", () => {
  for (const id of IDS) {
    expect(HOLDS[id], id).toBeDefined();
    expect(Boolean(FENCES[id]), id).toBe(WEAPONS[id].kind === "melee");
  }
});

test("a blow runs from the pose it began in without a jump", () => {
  for (const [id, f] of Object.entries(FENCES)) {
    for (const b of [...f.chain, f.heavy, f.thrust, f.over, f.sweep, f.rise]) {
      expect(blowAt(f.rest, b, 0)).toEqual([...f.rest]);
      let was = blowAt(f.rest, b, 0);
      for (let t = 0.005; t <= 1; t += 0.005) {
        const now = blowAt(f.rest, b, t);
        expect(now.every(Number.isFinite)).toBe(true);
        const step = Math.max(...now.slice(0, 3).map((v, i) => Math.abs(v - was[i])));
        expect(step, `${id} at ${t.toFixed(3)}`).toBeLessThan(0.1);
        was = now;
      }
    }
  }
  expect(BEATS.wind).toBeLessThan(BEATS.mid);
});

test("a thing that was hit sways and stands exactly as before", () => {
  const w = new Wobble();
  const q = new THREE.Quaternion();
  let most = 0;
  w.add({ model: "tree_a", x: 0, y: 0, z: 0, r: 0.5, h: 6, pose: (lean) => { q.copy(lean); most = Math.max(most, 1 - Math.abs(lean.w)); } });
  expect(w.hit({ x: 5, y: 1, z: 0 }, { x: 1, z: 0 }, 1)).toBeNull();
  expect(w.hit({ x: 0.5, y: 1, z: 0 }, { x: -1, z: 0 }, 1)).toBe("tree_a");
  for (let i = 0; i < 40; i++) {
    if (i % 4 === 0) w.hit({ x: 0.5, y: 1, z: 0 }, { x: -1, z: 0 }, 1);
    w.update(1 / 60);
  }
  expect(most).toBeGreaterThan(0);
  expect(Math.acos(1 - most) * 2).toBeLessThan(0.12);
  for (let i = 0; i < 600; i++) w.update(1 / 60);
  expect(q.angleTo(new THREE.Quaternion())).toBeLessThan(1e-6);
});

test("a struck body glows by the strength of the blow and cools down soon", () => {
  expect(struckHeat(0.3)).toBeLessThan(struckHeat(1));
  expect(struckHeat(9)).toBe(1);
  let heat = 1;
  let t = 0;
  while (heat > 0 && t < 3) {
    heat = cooled(heat, 1 / 60);
    t += 1 / 60;
  }
  expect(t).toBeGreaterThan(0.3);
  expect(t).toBeLessThan(1);
});
