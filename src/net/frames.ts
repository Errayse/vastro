import type { Payload } from "./types";

export type ByeReason = "left" | "closed" | "kicked";

export type Control =
  | { type: "ping"; stamp: string }
  | { type: "pong"; stamp: string }
  /** Everything up to `seq` has arrived. */
  | { type: "ack"; seq: number }
  /** Something after `seq` is missing: send it again. */
  | { type: "again"; seq: number }
  /** Signaling for a new direct connection, carried by the session itself. */
  | { type: "signal"; body: string }
  | { type: "bye"; reason: ByeReason };

export type Frame = { control: Control | null } | { seq: number; data: string } | { data: Payload };

const CONTROL = "\u0001";
const ESCAPE = "\u0002";
const NUMBERED = "\u0003";
const REASONS: readonly ByeReason[] = ["left", "closed", "kicked"];

export function encodeControl(control: Control): string {
  switch (control.type) {
    case "ping":
      return `${CONTROL}i${control.stamp}`;
    case "pong":
      return `${CONTROL}o${control.stamp}`;
    case "ack":
      return `${CONTROL}a${control.seq}`;
    case "again":
      return `${CONTROL}r${control.seq}`;
    case "signal":
      return `${CONTROL}s${control.body}`;
    case "bye":
      return `${CONTROL}b${control.reason}`;
    default: {
      const unhandled: never = control;
      return unhandled;
    }
  }
}

/** Only strings that start with one of the marker characters change on the wire. */
export function encodePayload(data: Payload): Payload {
  return typeof data === "string" && /^[\u0001-\u0003]/.test(data) ? ESCAPE + data : data;
}

export function encodeNumbered(seq: number, data: string): string {
  return `${NUMBERED}${seq}:${data}`;
}

function parseSeq(text: string): number | null {
  return /^\d{1,15}$/.test(text) ? Number(text) : null;
}

function parseControl(kind: string | undefined, rest: string): Control | null {
  switch (kind) {
    case "i":
      return { type: "ping", stamp: rest.slice(0, 32) };
    case "o":
      return { type: "pong", stamp: rest.slice(0, 32) };
    case "a":
    case "r": {
      const seq = parseSeq(rest);
      return seq === null ? null : { type: kind === "a" ? "ack" : "again", seq };
    }
    case "s":
      return { type: "signal", body: rest };
    case "b": {
      const reason = REASONS.find((r) => r === rest);
      return reason ? { type: "bye", reason } : null;
    }
    default:
      return null;
  }
}

/** `control: null` is a control frame this version does not know. */
export function decodeFrame(raw: Payload): Frame {
  if (typeof raw !== "string") return { data: raw };
  if (raw[0] === ESCAPE) return { data: raw.slice(1) };
  if (raw[0] === CONTROL) return { control: parseControl(raw[1], raw.slice(2)) };
  if (raw[0] !== NUMBERED) return { data: raw };
  const colon = raw.indexOf(":");
  const seq = colon > 0 ? parseSeq(raw.slice(1, colon)) : null;
  return seq === null ? { control: null } : { seq, data: raw.slice(colon + 1) };
}
