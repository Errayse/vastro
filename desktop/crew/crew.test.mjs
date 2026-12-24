import net from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeInvite, encodeInvite } from "./code.mjs";
import { createCrews } from "./crew.mjs";
import { localNetworks } from "./networks.mjs";

const META = { name: "Тест", isPublic: true, players: 1, stage: 0, inRun: false };
const apps = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.stop(8000);
});

function start() {
  const states = [];
  const app = createCrews({ onChange: (state) => states.push(state) });
  apps.push(app);
  const call = async (id, path, body) => (await app.door(id).request("POST", `/api/rooms${path}`, Buffer.from(JSON.stringify(body)))).json();
  return { app, states, call };
}
const accepts = (port) =>
  new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1", () => resolve(true) ?? socket.destroy());
    socket.on("error", () => resolve(false));
  });

describe.skipIf(localNetworks().length === 0)("crews between two apps", () => {
  it("are hosted, found, joined and closed without a server", async () => {
    const host = start();
    const guest = start();
    const { id } = await host.app.host();
    const { codes } = host.states.at(-1);
    const { port } = decodeInvite(codes.lan);
    const { code, hostToken } = await host.call(id, "", { meta: META });

    expect(await guest.app.nearby()).toEqual([{ ...META, code: codes.lan }]);
    expect(await host.app.nearby()).toEqual([]);
    const joined = await guest.app.join(codes.lan.toLowerCase());
    expect(joined).toEqual({ ok: true, id: expect.stringMatching(/^[0-9a-f]{16}$/), room: code });
    expect(await guest.call(joined.id, `/${code}/join`, {})).toMatchObject({ peerId: expect.any(String) });

    await host.call(id, `/${code}/poll`, { token: hostToken, cursor: 0, meta: { isPublic: false } });
    const latecomer = start();
    expect(await latecomer.app.nearby()).toEqual([]);

    await host.call(id, `/${code}/close`, { token: hostToken });
    await vi.waitFor(() => expect(host.states.at(-1)).toBeNull());
    await vi.waitFor(async () => expect(await accepts(port)).toBe(false));
  }, 20_000);

  it("get their own ports and secrets", async () => {
    const [one, two] = [start(), start()];
    await one.app.host();
    await two.app.host();
    const [a, b] = [one, two].map(({ states }) => decodeInvite(states.at(-1).codes.lan));
    expect(a.port).not.toBe(b.port);
    expect(a.secret).not.toBe(b.secret);
    expect(await one.app.join(encodeInvite({ ...b, secret: a.secret }))).toEqual({ ok: false, reason: "closed" });
  }, 20_000);

  it("name what is wrong with a code", async () => {
    const { app } = start();
    expect(await app.join("192.168.0.1:47624")).toEqual({ ok: false, reason: "bad-code" });
    const { address } = localNetworks()[0];
    expect(await app.join(encodeInvite({ address, port: 1999, secret: "0000000000" }))).toEqual({ ok: false, reason: "no-answer" });
  });
});
