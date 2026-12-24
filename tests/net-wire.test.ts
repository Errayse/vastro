import { describe, expect, it } from "vitest";
import { decodeFrame, encodeControl, encodePayload, type Control } from "../src/net/frames";
import { packSignals, parseSignals, type SignalItem } from "../src/net/signaling";
import { after, every } from "../src/net/timers";

describe("frames", () => {
  it("round-trips control frames", () => {
    const controls: Control[] = [
      { type: "ping", stamp: "12.5" },
      { type: "pong", stamp: "12.5" },
      { type: "bye", reason: "kicked" },
    ];
    for (const control of controls) expect(decodeFrame(encodeControl(control))).toEqual({ control });
    expect(decodeFrame("\u0001?")).toEqual({ control: null });
  });

  it("never mistakes a game payload for a control frame", () => {
    const forged = encodeControl({ type: "bye", reason: "closed" });
    for (const data of ["", "hi", '{"a":1}', forged, "\u0002x", "\u0002\u0001"]) {
      expect(decodeFrame(encodePayload(data))).toEqual({ data });
    }
    const buffer = new Uint8Array([1, 98]).buffer;
    expect(decodeFrame(encodePayload(buffer))).toEqual({ data: buffer });
  });
});

describe("signals", () => {
  it("splits large batches and keeps order", () => {
    const items: SignalItem[] = Array.from({ length: 200 }, (_, i) => ({
      t: "ice",
      c: { candidate: `${i} ${"x".repeat(150)}` },
    }));
    const bodies = packSignals(items);
    expect(bodies.length).toBeGreaterThan(1);
    for (const body of bodies) expect(body.length).toBeLessThan(16 * 1024);
    // The reader accepts 64 items per message, far above what one browser gathers.
    expect(parseSignals(packSignals(items.slice(0, 40))[0] ?? "")).toEqual(items.slice(0, 40));
  });

  it("ignores malformed input", () => {
    expect(parseSignals("{")).toEqual([]);
    expect(parseSignals("{}")).toEqual([]);
    expect(parseSignals('[null,1,{"t":"offer"},{"t":"ice","c":null},{"t":"x"},{"t":"bye"}]')).toEqual([
      { t: "bye" },
    ]);
  });
});

describe("timers without a worker", () => {
  it("fires, repeats and cancels", async () => {
    const log: string[] = [];
    after(5, () => log.push("once"));
    after(5, () => log.push("never"))();
    const stop = every(5, () => {
      log.push("tick");
      if (log.filter((x) => x === "tick").length === 3) stop();
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(log.filter((x) => x === "once")).toHaveLength(1);
    expect(log.filter((x) => x === "tick")).toHaveLength(3);
    expect(log).not.toContain("never");
  });
});
