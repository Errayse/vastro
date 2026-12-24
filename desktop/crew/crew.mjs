import { randomBytes } from "node:crypto";
import { decodeInvite, encodeInvite, isPublicAddress } from "./code.mjs";
import { createDoor } from "./door.mjs";
import { answerNearby, askNearby } from "./nearby.mjs";
import { findGateway, localNetworks, orderedNetworks } from "./networks.mjs";
import { LEASE_SECONDS, openToInternet } from "./router.mjs";
import { CrewRoom, ROOM_CODE } from "./rooms.mjs";
import { createCrewServer } from "./server.mjs";

/** Always the same when it is free, so that a player can also open it in the router by hand. */
export const CREW_PORT = 47624;
const WATCH_MS = 10_000;
/** The last lines of a closed room are on their way to its players. */
const GOODBYE_MS = 1500;
/** A crew stays in the list through a lost answer or two. */
const NEARBY_KEPT_MS = 12_000;
const MAX_DOORS = 4;

const newId = () => randomBytes(8).toString("hex");

function lanInvites(networks, port, secret) {
  const [main, ...rest] = networks
    .filter(({ address }, i) => i === 0 || !address.startsWith("169.254."))
    .map(({ name, address }) => ({ network: name, code: encodeInvite({ address, port, secret }) }));
  return { lan: main?.code, other: rest };
}

/** One crew hosted on this computer, from its first listening socket to the last one. */
class OwnCrew {
  id = newId();
  #secret = randomBytes(5).toString("hex");
  #ownerKey = randomBytes(16).toString("hex");
  #stopped = false;
  #port = 0;
  #networks = [];
  #mainAddress = null;
  #internet = { state: "checking" };
  #mapping = Promise.resolve();
  #renewAt = 0;
  #answering = null;
  #watch;

  constructor(report, onClosed) {
    this.report = report;
    this.room = new CrewRoom({ onClose: onClosed });
    this.server = createCrewServer({ room: this.room, key: this.#secret, ownerKey: this.#ownerKey });
  }

  async start() {
    this.#port = await this.server.listen(CREW_PORT);
    this.door = createDoor({ address: "127.0.0.1", port: this.#port, key: this.#ownerKey });
    const { networks, routed } = await orderedNetworks();
    this.#networks = networks;
    this.#mainAddress = routed ? networks[0].address : null;
    // Without discovery the crew still works by its code.
    this.#answering = await answerNearby({ describe: () => this.#describe(), networks: localNetworks }).catch(() => null);
    if (this.#stopped) {
      this.#answering?.close();
      return;
    }
    this.#openInternet();
    this.#watch = setInterval(() => void this.#check(), WATCH_MS);
  }

  get secret() {
    return this.#secret;
  }

  get state() {
    const { lan, other } = lanInvites(this.#networks, this.#port, this.#secret);
    const { state, address, port } = this.#internet;
    return {
      codes: { lan, internet: state === "open" ? encodeInvite({ address, port, secret: this.#secret }) : undefined, other },
      internet: state,
    };
  }

  #describe() {
    const [room] = this.room.list();
    if (!room) return null;
    const { code: _code, ...meta } = room;
    return { port: this.#port, secret: this.#secret, meta };
  }

  /** One at a time: a new attempt first takes back what the previous one has opened. */
  #openInternet() {
    const address = this.#mainAddress;
    this.#internet = { state: "checking", close: this.#internet.close };
    this.#mapping = this.#mapping.then(async () => {
      await this.#internet.close?.();
      this.#internet = this.#stopped ? { state: "no-upnp" } : await this.#reach(address).catch(() => ({ state: "no-upnp" }));
      this.#renewAt = performance.now() + (LEASE_SECONDS * 1000) / 3;
      if (!this.#stopped) this.report();
    });
  }

  async #reach(address) {
    if (!address) return { state: "no-upnp" };
    if (isPublicAddress(address)) return { state: "open", address, port: this.#port };
    return openToInternet({ address, port: this.#port, gateway: await findGateway(address) });
  }

  async #check() {
    const { networks, routed } = await orderedNetworks();
    if (this.#stopped) return;
    const list = (all) => all.map((n) => `${n.name} ${n.address}`).join();
    if (list(networks) !== list(this.#networks)) {
      this.#networks = networks;
      this.#answering?.refresh();
      this.report();
    }
    const main = routed ? networks[0].address : null;
    if (main !== this.#mainAddress) {
      this.#mainAddress = main;
      this.#openInternet();
      this.report();
    } else if (this.#internet.renew && performance.now() > this.#renewAt) {
      this.#renewAt = performance.now() + (LEASE_SECONDS * 1000) / 3;
      const { renew } = this.#internet;
      if (!(await renew()) && !this.#stopped && this.#internet.renew === renew) this.#openInternet();
    }
  }

  async stop(grace) {
    if (this.#stopped) return;
    this.#stopped = true;
    clearInterval(this.#watch);
    this.#answering?.close();
    await Promise.all([
      this.server.stop(grace),
      this.#mapping.then(() => this.#internet.close?.()),
    ]);
    this.door?.close();
  }
}

/**
 * Crews of this app: the one hosted here and those it visits. The page knows them only by opaque
 * ids, so it cannot name an address to connect to. `onChange` gets the hosted crew's state or null.
 */
export function createCrews({ onChange }) {
  let own = null;
  const stopping = new Set();
  const visits = new Map();
  const seen = new Map();
  let asking = null;

  function leave(crew, grace = GOODBYE_MS) {
    if (own === crew) {
      own = null;
      onChange(null);
    }
    const stop = crew.stop(grace).catch((error) => console.warn("closing the crew failed:", error?.code ?? error?.name));
    stopping.add(stop);
    void stop.finally(() => stopping.delete(stop));
  }

  function visit(target) {
    const id = newId();
    visits.set(id, createDoor(target));
    if (visits.size > MAX_DOORS) {
      const [oldest] = visits.keys();
      visits.get(oldest).close();
      visits.delete(oldest);
    }
    return id;
  }

  async function ask() {
    const crews = await askNearby({ networks: localNetworks() });
    const now = performance.now();
    for (const { secret, ...info } of crews) seen.set(secret, { info, at: now });
    for (const [secret, { at }] of seen) if (now - at > NEARBY_KEPT_MS) seen.delete(secret);
    return [...seen].filter(([secret]) => secret !== own?.secret).map(([, { info }]) => info);
  }

  return {
    async host() {
      if (own) leave(own);
      const crew = new OwnCrew(
        () => own === crew && onChange(crew.state),
        () => leave(crew),
      );
      own = crew;
      try {
        await crew.start();
      } catch (error) {
        leave(crew, 0);
        throw error;
      }
      if (own === crew) onChange(crew.state);
      return { id: crew.id };
    },

    close() {
      if (own) leave(own);
    },

    /** Checks the code and that its computer answers, before the game starts to join. */
    async join(code) {
      const target = decodeInvite(code);
      if (!target) return { ok: false, reason: "bad-code" };
      const id = visit({ address: target.address, port: target.port, key: target.secret });
      try {
        const answer = await visits.get(id).request("GET", "/api/rooms");
        await answer.body.cancel();
        if (answer.status === 200) return { ok: true, id, room: ROOM_CODE };
        return { ok: false, reason: "closed" };
      } catch {
        return { ok: false, reason: "no-answer" };
      }
    },

    nearby() {
      asking ??= ask().finally(() => (asking = null));
      return asking;
    },

    door: (id) => (own?.id === id ? own.door : visits.get(id)),

    /** For quitting: closes everything and gives the router back its port. */
    async stop(limit) {
      if (own) leave(own, 300);
      await Promise.race([Promise.allSettled(stopping), new Promise((resolve) => setTimeout(resolve, limit))]);
      for (const door of visits.values()) door.close();
    },
  };
}
