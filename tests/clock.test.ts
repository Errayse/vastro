import { describe, expect, it } from "vitest";
import { SnapClock } from "../src/game/core/clock";

/** Snapshots leave every `gap` seconds and take `trip()`; returns how often the drawn time ran out of data. */
function play(gap: number, trip: (sent: number) => number, seconds = 20, from = 5) {
  const clock = new SnapClock();
  const mail = Array.from({ length: Math.ceil(seconds / gap) }, (_, i) => ({ time: i * gap, at: 100 + i * gap + trip(i * gap) })).sort((a, b) => a.at - b.at);
  let newest = -1;
  let starved = 0;
  let frames = 0;
  let back = 0;
  for (let now = 100; now < 100 + seconds - 1; now += 1 / 60) {
    while (mail[0] && mail[0].at <= now) {
      const m = mail.shift();
      if (m && m.time > newest) clock.arrived((newest = m.time), now);
    }
    if (newest < 0) continue;
    const before = clock.time;
    clock.step(now, 1 / 60);
    if (now < 100 + from) continue;
    frames++;
    if (clock.time > newest) starved++;
    if (clock.time < before) back++;
  }
  return { starved: starved / frames, back, delay: clock.delay };
}

describe("snapshot clock", () => {
  it("stays close to the host on a steady direct connection", () => {
    const r = play(0.05, () => 0.03 + Math.random() * 0.01);
    expect(r.delay).toBeLessThan(0.13);
    expect(r.starved).toBeLessThan(0.02);
    expect(r.back).toBe(0);
  });
  it("waits longer on an uneven one instead of running out of snapshots", () => {
    const r = play(0.1, () => 0.12 + Math.random() * 0.15);
    expect(r.delay).toBeLessThan(0.35);
    expect(r.starved).toBeLessThan(0.05);
    expect(r.back).toBe(0);
  });
  it("follows a host that froze for a moment and stays behind ever since", () => {
    const r = play(0.05, (sent) => 0.03 + Math.random() * 0.01 + (sent > 5 ? 0.9 : 0), 30, 12);
    expect(r.starved).toBeLessThan(0.02);
    expect(r.back).toBe(0);
  });
});
