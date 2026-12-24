// Finds crews on the same network: a guest asks everyone, and hosts of open crews answer it directly.
// Only the host needs a fixed port, so on the guest's side Windows sees nothing but outgoing traffic.
import { randomBytes } from "node:crypto";
import dgram from "node:dgram";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { encodeInvite, isPlayable, SECRET_FORMAT } from "./code.mjs";
import { isNeighbour } from "./networks.mjs";
import { parseMeta } from "./rooms.mjs";

export const NEARBY_PORT = 47625;
const GROUP = "239.255.47.25";
const MARK = "vastro-crew-1";
const MAX_PACKET = 1024;
const MAX_CREWS = 32;
const ASK_AT = [0, 250];
const LISTEN_MS = 700;
const ANSWERS_PER_SECOND = 50;

function parsePacket(data) {
  if (data.length > MAX_PACKET) return null;
  try {
    const packet = JSON.parse(data.toString("utf8"));
    return packet?.mark === MARK && typeof packet.nonce === "string" && /^[0-9a-f]{16}$/.test(packet.nonce) ? packet : null;
  } catch {
    return null;
  }
}

/**
 * `describe` returns `{ port, secret, meta }` or null when the crew is not open to everyone.
 * The secret goes only to addresses of this computer's own networks.
 */
export async function answerNearby({ describe, networks, port = NEARBY_PORT }) {
  const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
  let answers = 0;
  const refill = setInterval(() => (answers = 0), 1000);
  socket.on("message", (data, from) => {
    const packet = parsePacket(data);
    if (!packet?.ask || answers >= ANSWERS_PER_SECOND || !isNeighbour(from.address, networks())) return;
    const crew = describe();
    if (!crew) return;
    answers++;
    socket.send(JSON.stringify({ mark: MARK, nonce: packet.nonce, crew }), from.port, from.address, () => undefined);
  });
  const joined = new Set();
  const join = () => {
    for (const { address } of networks()) {
      if (joined.has(address)) continue;
      try {
        socket.addMembership(GROUP, address);
        joined.add(address);
      } catch {
        // An adapter without multicast still gets the broadcast.
      }
    }
  };
  socket.bind(port, "0.0.0.0");
  try {
    await once(socket, "listening");
  } catch (error) {
    clearInterval(refill);
    socket.close();
    throw error;
  }
  socket.on("error", () => undefined);
  join();
  return {
    /** Call it when the computer's networks have changed. */
    refresh: join,
    close() {
      clearInterval(refill);
      socket.close();
    },
  };
}

/** What a stranger on the network claims about its crew, checked field by field. */
function parseCrew(crew, address) {
  try {
    const { port, secret, meta } = crew;
    if (!isPlayable(address, port) || !SECRET_FORMAT.test(secret)) return null;
    return { ...parseMeta(meta), secret, code: encodeInvite({ address, port, secret }) };
  } catch {
    return null;
  }
}

/** Asks on every network at once. The address of a crew is the one its answer came from. */
export async function askNearby({ networks, port = NEARBY_PORT, listenMs = LISTEN_MS }) {
  const nonce = randomBytes(8).toString("hex");
  const question = JSON.stringify({ mark: MARK, nonce, ask: true });
  const crews = new Map();
  const sockets = networks.map((network) => {
    const socket = dgram.createSocket("udp4");
    socket.on("error", () => undefined);
    socket.on("message", (data, from) => {
      const packet = parsePacket(data);
      if (packet?.nonce !== nonce || !packet.crew || !isNeighbour(from.address, [network])) return;
      const crew = parseCrew(packet.crew, from.address);
      // One computer may answer on several networks; the first answer came the fastest way.
      if (crew && !crews.has(crew.secret) && crews.size < MAX_CREWS) crews.set(crew.secret, crew);
    });
    const ask = () => {
      for (const target of [network.broadcast, GROUP]) {
        try {
          socket.send(question, port, target, () => undefined);
        } catch {
          return;
        }
      }
    };
    socket.bind(0, network.address, () => {
      socket.setBroadcast(true);
      try {
        socket.setMulticastInterface(network.address);
      } catch {
        // The broadcast is sent all the same.
      }
      for (const ms of ASK_AT) setTimeout(ask, ms).unref();
    });
    return socket;
  });
  await delay(listenMs);
  for (const socket of sockets) socket.close();
  return [...crews.values()];
}
