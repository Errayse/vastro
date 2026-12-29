import { afterEach, expect, it, vi } from "vitest";
import { AudioSys } from "../src/game/audio/audio";

/** Enough of Web Audio for one spoken line. */
function audio() {
  const started: number[] = [];
  const param = () => ({ value: 0, setTargetAtTime() {} });
  const node = () => {
    const n = { connect() { return n; }, gain: param(), frequency: param(), Q: param(), threshold: param(), ratio: param(), attack: param(), release: param() };
    return n;
  };
  class Fake {
    state = "running";
    currentTime = 0;
    sampleRate = 8000;
    destination = {};
    resume() { return Promise.resolve(); }
    createGain = node;
    createBiquadFilter = node;
    createDynamicsCompressor = node;
    createConvolver = node;
    createBuffer(_c: number, n: number) { return { getChannelData: () => new Float32Array(n) }; }
    decodeAudioData() { return Promise.resolve({ duration: 1.5 }); }
    createBufferSource() {
      return { buffer: null, connect() {}, start() { started.push(1); }, stop() {}, onended: null as null | (() => void) };
    }
  }
  vi.stubGlobal("AudioContext", Fake);
  return started;
}

afterEach(() => vi.unstubAllGlobals());

it("does not play a line that was stopped while its file was still loading", async () => {
  const started = audio();
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  vi.stubGlobal("fetch", async (url: string) => {
    if (String(url).includes("/audio/voice/")) {
      await held;
      return new Response(new Uint8Array([1, 2, 3]));
    }
    return Response.json({});
  });
  const sys = new AudioSys();
  // The first click waits for the files, as in the game.
  await sys.preload(() => {});
  await sys.unlock();
  const pending = sys.voice("run_g1_0", "vera");
  sys.hush();
  release();
  expect(await pending).toBe(0);
  expect(started).toHaveLength(0);
});

it("plays a line that was not stopped", async () => {
  const started = audio();
  vi.stubGlobal("fetch", async (url: string) => (String(url).includes("/audio/voice/") ? new Response(new Uint8Array([1, 2, 3])) : Response.json({})));
  const sys = new AudioSys();
  // The first click waits for the files, as in the game.
  await sys.preload(() => {});
  await sys.unlock();
  expect(await sys.voice("run_g1_0", "vera")).toBe(1.5);
  expect(started).toHaveLength(1);
});
