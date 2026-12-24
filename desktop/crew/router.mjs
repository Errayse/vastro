// Asks the home router to let players in: UPnP IGD first, then NAT-PMP.
import { randomInt } from "node:crypto";
import dgram from "node:dgram";
import http from "node:http";
import { isIPv4 } from "node:net";
import { isPublicAddress } from "./code.mjs";

/** Long enough for a missed renewal, short enough to disappear soon after a crash. */
export const LEASE_SECONDS = 1800;
const DESCRIPTION = "Vastro";
const SSDP = { address: "239.255.255.250", port: 1900 };
const PMP_PORT = 5351;
const SEARCH_MS = 2500;
/** After the first router has answered, others get this long. */
const SEARCH_MORE_MS = 400;
const HTTP_MS = 4000;
const MAX_ANSWER = 256 * 1024;
const MAX_ROUTERS = 4;
const TARGETS = [
  "urn:schemas-upnp-org:device:InternetGatewayDevice:1",
  "urn:schemas-upnp-org:device:InternetGatewayDevice:2",
  "urn:schemas-upnp-org:service:WANIPConnection:1",
  "urn:schemas-upnp-org:service:WANPPPConnection:1",
];
const SERVICE = /^urn:schemas-upnp-org:service:WAN(?:IP|PPP)Connection:[12]$/;
const ONLY_PERMANENT_LEASES = 725;

// --- UPnP -----------------------------------------------------------------

/** Text between the first `<name>` and `</name>`, for the flat XML that routers write. */
function tag(xml, name) {
  const start = xml.indexOf(`<${name}>`);
  const end = start < 0 ? -1 : xml.indexOf(`</${name}>`, start);
  return end < 0 ? "" : xml.slice(start + name.length + 2, end).trim();
}

function fetchText(url, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request(url, { method, headers: { ...headers, Connection: "close" }, agent: false }, (answer) => {
      const chunks = [];
      let size = 0;
      answer.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_ANSWER) request.destroy(new Error("the router's answer is too long"));
        else chunks.push(chunk);
      });
      answer.on("end", () => resolve({ status: answer.statusCode, text: Buffer.concat(chunks).toString("utf8") }));
      answer.on("error", reject);
    });
    const timer = setTimeout(() => request.destroy(new Error("the router did not answer in time")), HTTP_MS);
    request.on("close", () => clearTimeout(timer));
    request.on("error", reject);
    request.end(body);
  });
}

/** Any device can answer the search, so it may only name itself. */
function ownUrl(text, address, base) {
  const url = URL.parse(text, base);
  return url?.protocol === "http:" && url.hostname === address ? url : null;
}

function searchRouters(address, ssdp) {
  return new Promise((resolve) => {
    const found = new Map();
    const socket = dgram.createSocket("udp4");
    let timer;
    const finish = () => {
      clearTimeout(timer);
      socket.close();
      resolve([...found.values()]);
    };
    timer = setTimeout(finish, SEARCH_MS);
    socket.on("error", () => undefined);
    socket.on("message", (data, from) => {
      const location = /^location:\s*(\S+)/im.exec(data.toString("latin1"))?.[1];
      const url = location && ownUrl(location, from.address);
      if (!url || found.has(url.href) || found.size >= MAX_ROUTERS) return;
      if (found.size === 0) {
        clearTimeout(timer);
        timer = setTimeout(finish, SEARCH_MORE_MS);
      }
      found.set(url.href, url);
    });
    socket.bind(0, address, () => {
      try {
        socket.setMulticastInterface(address);
      } catch {
        // The system then picks the interface itself.
      }
      const ask = () => {
        for (const target of TARGETS) {
          const text = `M-SEARCH * HTTP/1.1\r\nHOST: ${SSDP.address}:${SSDP.port}\r\nMAN: "ssdp:discover"\r\nMX: 1\r\nST: ${target}\r\n\r\n`;
          socket.send(text, ssdp.port, ssdp.address, () => undefined);
        }
      };
      ask();
      // UDP may lose the first question. The timer dies with the socket.
      setTimeout(() => {
        if (found.size === 0) ask();
      }, 700);
    });
  });
}

async function readServices(location) {
  const { status, text } = await fetchText(location);
  if (status !== 200) return [];
  const base = tag(text, "URLBase") || location.href;
  return text.split("<service>").slice(1).flatMap((part) => {
    const type = tag(part, "serviceType");
    const url = SERVICE.test(type) ? ownUrl(tag(part, "controlURL"), location.hostname, base) : null;
    return url ? [{ type, url }] : [];
  });
}

function upnpRouter({ type, url }, client) {
  async function call(action, fields = {}) {
    const inside = Object.entries(fields).map(([name, value]) => `<${name}>${value}</${name}>`).join("");
    const body = `<?xml version="1.0"?>\r\n<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${type}">${inside}</u:${action}></s:Body></s:Envelope>\r\n`;
    const { status, text } = await fetchText(url, {
      method: "POST",
      headers: { "Content-Type": 'text/xml; charset="utf-8"', "Content-Length": Buffer.byteLength(body), SOAPAction: `"${type}#${action}"` },
      body,
    });
    if (status !== 200) throw Object.assign(new Error(`${action} was refused`), { code: Number(tag(text, "errorCode")) || status });
    return text;
  }
  const place = (port) => ({ NewRemoteHost: "", NewExternalPort: port, NewProtocol: "TCP" });
  return {
    externalAddress: async () => tag(await call("GetExternalIPAddress"), "NewExternalIPAddress"),
    isConnected: async () => tag(await call("GetStatusInfo"), "NewConnectionStatus") === "Connected",
    async open(outside, inside) {
      const add = (seconds) => call("AddPortMapping", {
        ...place(outside), NewInternalPort: inside, NewInternalClient: client, NewEnabled: 1, NewPortMappingDescription: DESCRIPTION, NewLeaseDuration: seconds,
      });
      try {
        await add(LEASE_SECONDS);
      } catch (error) {
        if (error.code !== ONLY_PERMANENT_LEASES) throw error;
        await add(0);
      }
      return outside;
    },
    close: (outside) => call("DeletePortMapping", place(outside)),
  };
}

// --- NAT-PMP --------------------------------------------------------------

function pmpRouter(gateway, port) {
  /** Repeats the question, because it travels over UDP. */
  function call(question, size) {
    return new Promise((resolve, reject) => {
      const socket = dgram.createSocket("udp4");
      const timers = [0, 250, 750].map((ms) => setTimeout(() => socket.send(question, port, gateway, () => undefined), ms));
      const finish = (settle, value) => {
        for (const timer of timers) clearTimeout(timer);
        socket.close();
        settle(value);
      };
      timers.push(setTimeout(() => finish(reject, new Error("NAT-PMP did not answer")), 1500));
      socket.once("error", (error) => finish(reject, error));
      socket.on("message", (data, from) => {
        if (from.address !== gateway || data.length < size || data[0] !== 0 || data[1] !== question[1] + 128) return;
        const code = data.readUInt16BE(2);
        if (code === 0) finish(resolve, data);
        else finish(reject, Object.assign(new Error("NAT-PMP refused"), { code }));
      });
    });
  }
  let inside = 0;
  function map(outside, seconds) {
    const question = Buffer.alloc(12);
    question[1] = 2;
    question.writeUInt16BE(inside, 4);
    question.writeUInt16BE(outside, 6);
    question.writeUInt32BE(seconds, 8);
    return call(question, 16);
  }
  return {
    isConnected: async () => false,
    externalAddress: async () => [...(await call(Buffer.from([0, 0]), 12)).subarray(8, 12)].join("."),
    async open(outside, own) {
      inside = own;
      return (await map(outside, LEASE_SECONDS)).readUInt16BE(10);
    },
    close: () => map(0, 0),
  };
}

// --- both -----------------------------------------------------------------

async function* routers({ address, gateway, ssdp, pmpPort }) {
  for (const location of await searchRouters(address, ssdp)) {
    const services = await readServices(location).catch(() => []);
    for (const service of services) yield upnpRouter(service, address);
  }
  if (gateway) yield pmpRouter(gateway, pmpPort);
}

async function openAny(router, port) {
  for (const outside of [port, randomInt(20_000, 60_000), randomInt(20_000, 60_000)]) {
    try {
      return await router.open(outside, port);
    } catch (error) {
      // Without an error code the router did not answer at all, and asking again only takes time.
      if (error.code === undefined) return null;
    }
  }
  return null;
}

/**
 * Opens `port` of `address` to the internet. The result's `state` is "open", "cgnat" when the
 * router itself has no public address, or "no-upnp" when no router did it.
 */
export async function openToInternet({ address, port, gateway, ssdp = SSDP, pmpPort = PMP_PORT }) {
  let behindNat = false;
  for await (const router of routers({ address, gateway, ssdp, pmpPort })) {
    const external = await router.externalAddress().catch(() => "");
    if (!isIPv4(external) || external === "0.0.0.0") {
      // miniupnpd, which many routers run, hides a private address instead of naming it.
      behindNat ||= await router.isConnected().catch(() => false);
      continue;
    }
    if (!isPublicAddress(external)) {
      behindNat = true;
      continue;
    }
    const outside = await openAny(router, port);
    if (outside === null) continue;
    return {
      state: "open",
      address: external,
      port: outside,
      /** False when the router has lost the port or got another address: then start over. */
      renew: async () => {
        try {
          return (await router.open(outside, port)) === outside && (await router.externalAddress()) === external;
        } catch {
          return false;
        }
      },
      close: () => router.close(outside).then(() => undefined, () => undefined),
    };
  }
  return { state: behindNat ? "cgnat" : "no-upnp" };
}
