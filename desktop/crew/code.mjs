import { createHash } from "node:crypto";
import { isIPv4 } from "node:net";

export const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const LENGTH = 20;
const GROUP = 5;
const SECRET_BYTES = 5;
const CHECK_BITS = 11n;

export const SECRET_FORMAT = /^[0-9a-f]{10}$/;

export const toNumber = (address) => address.split(".").reduce((sum, part) => sum * 256 + Number(part), 0);
const toAddress = (number) => [24, 16, 8, 0].map((shift) => (number >>> shift) & 255).join(".");

const block = (address, bits) => ({ start: toNumber(address), size: 2 ** (32 - bits) });
const within = (address, blocks) => {
  const number = toNumber(address);
  return blocks.some(({ start, size }) => number >= start && number < start + size);
};

/** No computer of another player can have these: this host, loopback, multicast and reserved. */
const UNUSABLE = [block("0.0.0.0", 8), block("127.0.0.0", 8), block("224.0.0.0", 3)];
/** Not reachable from the internet; 100.64/10 is what providers give to customers behind CGNAT. */
const INTERNAL = [
  ...UNUSABLE,
  block("10.0.0.0", 8),
  block("100.64.0.0", 10),
  block("169.254.0.0", 16),
  block("172.16.0.0", 12),
  block("192.0.0.0", 24),
  block("192.168.0.0", 16),
  block("198.18.0.0", 15),
];

export const isPublicAddress = (address) => isIPv4(address) && !within(address, INTERNAL);

/** Where a guest's app agrees to connect. Ports below 1024 belong to other services. */
export const isPlayable = (address, port) =>
  isIPv4(address) && !within(address, UNUSABLE) && Number.isInteger(port) && port >= 1024 && port <= 65535;

function checksum(payload) {
  const hex = payload.toString(16).padStart(22, "0");
  return BigInt(createHash("sha256").update(`vastro-crew-1:${hex}`).digest().readUInt16BE(0)) >> (16n - CHECK_BITS);
}

/** Address, port, secret and checksum, 99 bits, as four groups of five characters. */
export function encodeInvite({ address, port, secret }) {
  if (!isPlayable(address, port) || !SECRET_FORMAT.test(secret)) throw new Error("not an invite");
  const payload = (BigInt(toNumber(address)) << 56n) | (BigInt(port) << 40n) | BigInt(`0x${secret}`);
  let rest = (payload << CHECK_BITS) | checksum(payload);
  let text = "";
  for (let i = 0; i < LENGTH; i++) {
    text = ALPHABET[Number(rest % 31n)] + text;
    rest /= 31n;
  }
  return text.match(new RegExp(`.{${GROUP}}`, "g")).join("-");
}

/** Null for anything that `encodeInvite` could not have made. */
export function decodeInvite(code) {
  if (typeof code !== "string" || code.length > 64) return null;
  const text = code.toUpperCase().replace(/[\s-]/g, "");
  if (text.length !== LENGTH) return null;
  let value = 0n;
  for (const letter of text) {
    const digit = ALPHABET.indexOf(letter);
    if (digit < 0) return null;
    value = value * 31n + BigInt(digit);
  }
  const payload = value >> CHECK_BITS;
  if (payload >> 88n !== 0n || checksum(payload) !== (value & ((1n << CHECK_BITS) - 1n))) return null;
  const address = toAddress(Number(payload >> 56n));
  const port = Number((payload >> 40n) & 0xffffn);
  const secret = (payload & 0xffffffffffn).toString(16).padStart(SECRET_BYTES * 2, "0");
  return isPlayable(address, port) ? { address, port, secret } : null;
}
