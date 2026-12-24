// The room API of src/app/api/rooms over HTTP, on a port that may face the internet.
import { createHash, timingSafeEqual } from "node:crypto";
import http from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import {
  HOST, parseBody, parseCursor, parseDrop, parseMeta, parseOutgoing, parsePartialMeta, parsePeerId, parseRelayBody, parseToken,
  ROOM_CODE, RoomError,
} from "./rooms.mjs";

export const KEY_HEADER = "x-crew-key";

const SMALL_BODY = 4 * 1024;
const SIGNAL_BODY = 36 * 1024;
const RELAY_BODY = 160 * 1024;
const MAX_DRAIN = 256 * 1024;

export const LIMITS = {
  connections: 96,
  /** Three guests may share one address, and each keeps up to eight connections. */
  connectionsPerAddress: 32,
  wrongKeysPerMinute: 10,
  joinsPerMinute: 30,
  requestsPerSecond: 150,
  headersMs: 5000,
  requestMs: 10_000,
  idleMs: 30_000,
  /** What a slow reader may leave unsent before it is cut off. */
  unsentBytes: 1024 * 1024,
};

const STATUS = {
  bad_request: 400,
  forbidden: 403,
  not_found: 404,
  room_not_found: 404,
  peer_not_found: 404,
  method_not_allowed: 405,
  room_full: 409,
  too_large: 413,
  unsupported_media_type: 415,
  rate_limited: 429,
  queue_full: 429,
};

const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

const digest = (text) => createHash("sha256").update(text).digest();
const isLocal = (address) => address === "127.0.0.1";

/** Counts events per address in fixed windows. */
class Counter {
  #windows = new Map();
  constructor(ms) {
    this.ms = ms;
  }
  add(address) {
    const now = performance.now();
    if (this.#windows.size > 2000) for (const [key, w] of this.#windows) if (now >= w.end) this.#windows.delete(key);
    const window = this.#windows.get(address);
    if (window && now < window.end) return ++window.hits;
    this.#windows.set(address, { hits: 1, end: now + this.ms });
    return 1;
  }
  hits(address) {
    const window = this.#windows.get(address);
    return window && performance.now() < window.end ? window.hits : 0;
  }
}

async function readJson(request, limit) {
  const type = request.headers["content-type"]?.split(";")[0].trim().toLowerCase();
  if (type !== "application/json") throw new RoomError("unsupported_media_type");
  if (Number(request.headers["content-length"] ?? 0) > limit) throw new RoomError("too_large");
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) throw new RoomError("too_large");
    chunks.push(chunk);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new RoomError("bad_request");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new RoomError("bad_request");
  return parsed;
}

/** Closing with an unread body would lose the answer on its way, but nobody gets to send without end. */
function drain(request) {
  if (request.complete) return;
  let left = MAX_DRAIN;
  request.on("data", (chunk) => {
    left -= chunk.length;
    if (left < 0) request.destroy();
  });
}

function reply(request, response, status, body) {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    ...HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
  });
  response.end(text);
  drain(request);
}

async function streamLines(response, lines, stop) {
  response.on("close", () => stop.abort());
  let next = await lines.next();
  response.writeHead(200, { ...HEADERS, "Cache-Control": "no-store, no-transform", "Content-Type": "application/x-ndjson; charset=utf-8" });
  for (; !next.done; next = await lines.next()) {
    response.write(`${JSON.stringify(next.value)}\n`);
    if (response.writableLength > LIMITS.unsentBytes) {
      response.destroy();
      return;
    }
  }
  response.end();
}

const ACTIONS = {
  join: { limit: SMALL_BODY, run: (room) => room.join() },
  poll: {
    limit: SMALL_BODY,
    run(room, input) {
      const caller = { token: parseToken(input.token), cursor: parseCursor(input.cursor) };
      const messages = input.peerId === undefined
        ? room.pollAsHost({ ...caller, meta: parsePartialMeta(input.meta), drop: parseDrop(input.drop) })
        : room.pollAsPeer({ ...caller, peerId: parsePeerId(input.peerId) });
      return { messages };
    },
  },
  signal: {
    limit: SIGNAL_BODY,
    run(room, input) {
      const token = parseToken(input.token);
      const body = parseBody(input.body);
      if (input.peerId === undefined) room.sendFromHost(token, parsePeerId(input.to), body);
      else room.sendFromPeer(parsePeerId(input.peerId), token, body);
      return { ok: true };
    },
  },
  close: {
    limit: SMALL_BODY,
    run(room, input) {
      room.close(parseToken(input.token));
      return { ok: true };
    },
  },
  "relay/send": {
    limit: RELAY_BODY,
    run(room, input) {
      const token = parseToken(input.token);
      if (input.peerId === undefined) room.relaySend(token, undefined, parseOutgoing(input.out));
      else room.relaySend(token, parsePeerId(input.peerId), [[HOST, parseRelayBody(input.body)]]);
      return { ok: true };
    },
  },
};

/**
 * `key` is the invite's secret. `ownerKey` never leaves this computer and is the only one that may
 * create the room, so a guest cannot replace it.
 */
export function createCrewServer({ room, key, ownerKey }) {
  const keyHash = digest(key);
  const ownerHash = digest(ownerKey);
  const wrongKeys = new Counter(60_000);
  const joins = new Counter(60_000);
  const requests = new Counter(1000);
  const connections = new Map();

  /** Both comparisons always run, so the time does not tell which one failed. */
  function roleOf(request) {
    const given = digest(String(request.headers[KEY_HEADER] ?? ""));
    const guest = timingSafeEqual(given, keyHash);
    const owner = timingSafeEqual(given, ownerHash);
    return owner ? "owner" : guest ? "guest" : null;
  }

  async function handle(request, response) {
    const address = request.socket.remoteAddress;
    if (request.headers.origin !== undefined || !["none", undefined].includes(request.headers["sec-fetch-site"])) {
      throw new RoomError("forbidden");
    }
    const role = roleOf(request);
    if (!role) {
      if (!isLocal(address) && wrongKeys.add(address) >= LIMITS.wrongKeysPerMinute) {
        request.socket.destroy();
        return;
      }
      throw new RoomError("not_found");
    }
    if (role === "guest" && requests.add(address) > LIMITS.requestsPerSecond) throw new RoomError("rate_limited");

    if (request.url === "/api/rooms") {
      if (request.method === "GET") {
        reply(request, response, 200, { rooms: room.list() });
        return;
      }
      if (request.method !== "POST") throw new RoomError("method_not_allowed");
      if (role !== "owner") throw new RoomError("forbidden");
      const { meta } = await readJson(request, SMALL_BODY);
      reply(request, response, 200, room.create(parseMeta(meta)));
      return;
    }

    const [, code, name] = /^\/api\/rooms\/([\w-]{1,16})\/([a-z/]{1,16})$/.exec(request.url) ?? [];
    const reads = name === "relay/read";
    if (!reads && !Object.hasOwn(ACTIONS, name ?? "")) throw new RoomError("not_found");
    if (request.method !== "POST") throw new RoomError("method_not_allowed");
    const input = await readJson(request, reads ? SMALL_BODY : ACTIONS[name].limit);
    if (name === "join" && joins.add(address) > LIMITS.joinsPerMinute) throw new RoomError("rate_limited");
    if (code !== ROOM_CODE) throw new RoomError("room_not_found");
    if (!reads) {
      reply(request, response, 200, ACTIONS[name].run(room, input));
      return;
    }

    const who = {
      token: parseToken(input.token),
      peerId: input.peerId === undefined ? undefined : parsePeerId(input.peerId),
      cursor: parseCursor(input.cursor),
    };
    const stop = new AbortController();
    await streamLines(response, room.relayRead(who, input.stream === true, stop.signal), stop);
  }

  const server = http.createServer(
    {
      noDelay: true,
      maxHeaderSize: 8 * 1024,
      headersTimeout: LIMITS.headersMs,
      requestTimeout: LIMITS.requestMs,
      keepAliveTimeout: LIMITS.idleMs,
      connectionsCheckingInterval: 1000,
    },
    (request, response) => {
      handle(request, response).catch((error) => {
        if (response.headersSent || response.destroyed) {
          response.destroy();
          return;
        }
        const known = error instanceof RoomError;
        // The message may quote what a stranger sent, so only the type is logged.
        if (!known && !request.destroyed) console.error("crew server failed:", error?.name);
        reply(request, response, known ? STATUS[error.code] : 500, { error: known ? error.code : "internal" });
      });
    },
  );
  server.on("clientError", (_error, socket) => socket.destroy());
  server.on("connection", (socket) => {
    const address = socket.remoteAddress ?? "";
    if (isLocal(address)) return;
    const own = connections.get(address) ?? 0;
    const total = [...connections.values()].reduce((sum, n) => sum + n, 0);
    if (own >= LIMITS.connectionsPerAddress || total >= LIMITS.connections || wrongKeys.hits(address) >= LIMITS.wrongKeysPerMinute) {
      socket.destroy();
      return;
    }
    connections.set(address, own + 1);
    socket.once("close", () => {
      const left = (connections.get(address) ?? 1) - 1;
      if (left > 0) connections.set(address, left);
      else connections.delete(address);
    });
  });

  return {
    /** Returns the port: any free one when `port` is taken, for example by a second copy of the game. */
    async listen(port, address = "0.0.0.0") {
      server.listen(port, address);
      try {
        await once(server, "listening");
      } catch (error) {
        if (error.code !== "EADDRINUSE" && error.code !== "EACCES") throw error;
        server.listen(0, address);
        await once(server, "listening");
      }
      return server.address().port;
    },
    /** Takes no new connections at once; players get `grace` to read the last lines. */
    async stop(grace) {
      server.close();
      room.shutdown();
      await delay(grace);
      server.closeAllConnections();
    },
  };
}
