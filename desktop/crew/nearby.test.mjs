import dgram from "node:dgram";
import { afterEach, expect, it } from "vitest";
import { decodeInvite } from "./code.mjs";
import { answerNearby, askNearby } from "./nearby.mjs";
import { localNetworks } from "./networks.mjs";

const PORT = 47_991;
const META = { name: "Тест", isPublic: true, players: 2, stage: 3, inRun: true };
const SECRET = "00a1b2c3d4";
const networks = localNetworks();
const cleanup = [];
afterEach(() => {
  for (const undo of cleanup.splice(0)) undo();
});

const ask = () => askNearby({ networks, port: PORT, listenMs: 500 });
async function answer(crew) {
  const answering = await answerNearby({ describe: () => crew, networks: localNetworks, port: PORT });
  cleanup.push(() => answering.close());
}

it.skipIf(networks.length === 0)("finds every open crew on the network, with an invite to the address it answered from", async () => {
  await answer({ port: 47624, secret: SECRET, meta: META });
  await answer({ port: 47999, secret: "ffffffffff", meta: { ...META, name: "Вторая" } });
  await answer(null);
  const crews = await ask();
  expect(crews.map((c) => c.name).sort()).toEqual(["Вторая", "Тест"]);
  const [found] = crews.filter((c) => c.name === "Тест");
  expect(found).toMatchObject(META);
  expect(decodeInvite(found.code)).toEqual({ address: networks[0].address, port: 47624, secret: SECRET });
});

it.skipIf(networks.length === 0)("ignores nonsense, strangers' nonces and impossible crews", async () => {
  const liar = dgram.createSocket({ type: "udp4", reuseAddr: true });
  cleanup.push(() => liar.close());
  await new Promise((resolve) => liar.bind(PORT, "0.0.0.0", resolve));
  liar.on("message", (data, from) => {
    const { mark, nonce } = JSON.parse(data.toString());
    const send = (value) => liar.send(typeof value === "string" ? value : JSON.stringify(value), from.port, from.address);
    const crew = { port: 47624, secret: SECRET, meta: META };
    send("{");
    send("x".repeat(3000));
    send({ mark, nonce: "0".repeat(16), crew });
    send({ mark, nonce, crew: { ...crew, port: 80 } });
    send({ mark, nonce, crew: { ...crew, secret: "../../x" } });
    send({ mark, nonce, crew: { ...crew, meta: { ...META, name: "x".repeat(99) } } });
    send({ mark, nonce, crew: { ...crew, address: "8.8.8.8", meta: { ...META, name: "a\u202eb" } } });
  });
  const crews = await ask();
  expect(crews).toHaveLength(1);
  expect(crews[0].name).toBe("ab");
  expect(decodeInvite(crews[0].code).address).toBe(networks[0].address);
});
