import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PeerLink, type LossReason } from "../src/net/link";
import type { RelayPort } from "../src/net/relay";
import type { RtcEvents } from "../src/net/rtc";
import type { SignalItem } from "../src/net/signaling";
import type { LinkState, Payload } from "../src/net/types";

/** Stands in for WebRTC: the two newest attempts are joined while `works` holds. */
const wire = vi.hoisted(() => ({ works: true, mute: false, ends: [] as { events: RtcEvents; isOpen: boolean; answered: boolean }[] }));

vi.mock("../src/net/rtc", () => ({
  Rtc: class {
    isOpen = false;
    answered = false;
    constructor(readonly events: RtcEvents) {
      wire.ends.push(this);
    }
    offer() {
      this.events.onSignal({ t: "offer", sdp: "o", v: 2 });
    }
    acceptOffer() {
      this.events.onSignal({ t: "answer", sdp: "a", v: 2 });
    }
    acceptAnswer() {
      if (!wire.works) return;
      for (const end of wire.ends.slice(-2)) {
        end.isOpen = true;
        end.events.onOpen();
      }
    }
    addCandidate() {}
    send(frame: Payload) {
      const other = wire.ends.slice(-2).find((end) => end !== this);
      if (this.isOpen && !wire.mute) queueMicrotask(() => other?.events.onFrame(frame));
    }
    close() {
      this.isOpen = false;
    }
  },
}));

const RELAY_MS = 150;

function pair() {
  const log = { host: [] as Payload[], client: [] as Payload[], states: [] as LinkState[], lost: [] as LossReason[] };
  const on = { host: false, client: false };
  let host: PeerLink;
  let client: PeerLink;
  const port = (me: "host" | "client"): RelayPort => ({
    start: () => void (on[me] = true),
    stop: () => void (on[me] = false),
    send: (frame) => {
      const other = me === "host" ? "client" : "host";
      setTimeout(() => {
        if (on[other]) (other === "host" ? host : client).fromRelay(frame);
      }, RELAY_MS);
    },
    flush: () => {},
  });
  const signalTo = (to: "host" | "client") => (item: SignalItem) => void setTimeout(() => (to === "host" ? host : client).signal(item), 50);
  host = new PeerLink({ onSignal: signalTo("client"), onOpen: () => {}, onMessage: (d) => log.host.push(d), onState: () => {}, onLost: (r) => log.lost.push(r) }, port("host"), "host");
  client = new PeerLink({ onSignal: signalTo("host"), onOpen: () => {}, onMessage: (d) => log.client.push(d), onState: (s) => log.states.push(s), onLost: (r) => log.lost.push(r) }, port("client"), "client");
  client.offer();
  return { host, client, log };
}

const numbers = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => String(from + i));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  wire.works = true;
  wire.mute = false;
  wire.ends.length = 0;
});
afterEach(() => vi.useRealTimers());

describe("peer link", () => {
  it("uses the direct route when there is one", async () => {
    const { host, client, log } = pair();
    await vi.advanceTimersByTimeAsync(300);
    expect(client.state).toBe("direct");
    for (const n of numbers(0, 50)) host.send(n, true);
    await vi.advanceTimersByTimeAsync(100);
    expect(log.client).toEqual(numbers(0, 50));
  });

  it("joins through the relay when no direct route opens", async () => {
    wire.works = false;
    const { client, host, log } = pair();
    await vi.advanceTimersByTimeAsync(1000);
    expect(client.isOpen).toBe(false);
    client.useRelay();
    await vi.advanceTimersByTimeAsync(3000);
    expect([client.isOpen, host.isOpen, client.state]).toEqual([true, true, "relay"]);
    client.send("hello", true);
    await vi.advanceTimersByTimeAsync(500);
    expect(log.host).toEqual(["hello"]);
  });

  it("loses and repeats nothing when the direct route dies, and returns to it later", async () => {
    const { client, host, log } = pair();
    await vi.advanceTimersByTimeAsync(300);
    let sent = 0;
    const talk = async (ms: number) => {
      for (let t = 0; t < ms; t += 50) {
        host.send(String(sent), true);
        client.send(String(sent++), true);
        await vi.advanceTimersByTimeAsync(50);
      }
    };
    await talk(1000);
    wire.mute = true;
    await talk(1500);
    for (const end of wire.ends.slice()) end.events.onDown();
    await talk(6000);
    expect(log.states).toContain("relay");
    wire.mute = false;
    await talk(9000);
    expect(client.state).toBe("direct");
    await vi.advanceTimersByTimeAsync(4000);
    expect(log.host).toEqual(numbers(0, sent));
    expect(log.client).toEqual(numbers(0, sent));
    expect(log.lost).toEqual([]);
  });

  it("moves to the relay when the direct route only goes silent, and gives up when everything is", async () => {
    const { client, host, log } = pair();
    await vi.advanceTimersByTimeAsync(300);
    wire.mute = true;
    host.send("late", true);
    await vi.advanceTimersByTimeAsync(9000);
    expect(client.state).toBe("relay");
    expect(log.client).toEqual(["late"]);
    host.close("closed");
    await vi.advanceTimersByTimeAsync(1000);
    expect(log.lost).toEqual(["closed"]);
  });
});
