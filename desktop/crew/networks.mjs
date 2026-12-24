import { execFile } from "node:child_process";
import dgram from "node:dgram";
import { readFile } from "node:fs/promises";
import { isIPv4 } from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { toNumber } from "./code.mjs";

const run = promisify(execFile);

const sameNetwork = (a, b, netmask) => ((toNumber(a) & toNumber(netmask)) ^ (toNumber(b) & toNumber(netmask))) === 0;

function broadcastOf(address, netmask) {
  const parts = address.split(".").map(Number);
  return netmask.split(".").map((mask, i) => parts[i] | (~Number(mask) & 255)).join(".");
}

/** Every IPv4 network of this computer, including virtual ones like Radmin VPN or ZeroTier. */
export function localNetworks() {
  return Object.entries(os.networkInterfaces()).flatMap(([name, entries]) =>
    (entries ?? [])
      .filter((entry) => entry.family === "IPv4" && !entry.internal)
      .map(({ address, netmask }) => ({ name, address, netmask, broadcast: broadcastOf(address, netmask) })),
  );
}

export const isNeighbour = (address, networks) =>
  isIPv4(address) && networks.some((network) => sameNetwork(address, network.address, network.netmask));

/** The address this computer uses towards the internet. Connecting a UDP socket sends nothing. */
function routedAddress() {
  return new Promise((resolve) => {
    const socket = dgram.createSocket("udp4");
    const finish = (address) => {
      socket.close();
      resolve(address);
    };
    socket.once("error", () => finish(null));
    socket.connect(53, "1.1.1.1", () => finish(socket.address().address));
  });
}

/** The network with the router comes first; without one, the first that is not self-assigned. */
export async function orderedNetworks() {
  const networks = localNetworks();
  const main = await routedAddress();
  const rank = ({ address }) => (address === main ? 0 : address.startsWith("169.254.") ? 2 : 1);
  return { networks: networks.sort((a, b) => rank(a) - rank(b)), routed: networks.some((n) => n.address === main) };
}

async function windowsGateway(address) {
  const route = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "route.exe");
  const { stdout } = await run(route, ["print", "-4", "0.0.0.0"], { windowsHide: true, timeout: 3000 });
  return parseRoutePrint(stdout, address);
}

/** The words in this table are translated, the numbers are not. */
export function parseRoutePrint(text, address) {
  for (const [, gateway, own] of text.matchAll(/^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\S+)\s+(\S+)\s+\d+/gm)) {
    if (own === address && isIPv4(gateway)) return gateway;
  }
  return null;
}

async function linuxGateway() {
  for (const line of (await readFile("/proc/net/route", "utf8")).split("\n").slice(1)) {
    const [, destination, gateway] = line.split("\t");
    if (destination === "00000000" && gateway) return Buffer.from(gateway, "hex").reverse().join(".");
  }
  return null;
}

/** The router's address, or null when the system does not tell. */
export async function findGateway(address) {
  try {
    return process.platform === "win32" ? await windowsGateway(address) : await linuxGateway();
  } catch {
    return null;
  }
}
