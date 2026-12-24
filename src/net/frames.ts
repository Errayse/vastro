import type { Payload } from "./types";

export type ByeReason = "left" | "closed" | "kicked";

export type Control =
  | { type: "ping"; stamp: string }
  | { type: "pong"; stamp: string }
  | { type: "bye"; reason: ByeReason };

export type Frame = { control: Control | null } | { data: Payload };

const CONTROL = "\u0001";
const ESCAPE = "\u0002";
const REASONS: readonly ByeReason[] = ["left", "closed", "kicked"];

export function encodeControl(control: Control): string {
  switch (control.type) {
    case "ping":
      return `${CONTROL}i${control.stamp}`;
    case "pong":
      return `${CONTROL}o${control.stamp}`;
    case "bye":
      return `${CONTROL}b${control.reason}`;
    default: {
      const unhandled: never = control;
      return unhandled;
    }
  }
}

/** Only strings that start with one of the two marker characters change on the wire. */
export function encodePayload(data: Payload): Payload {
  return typeof data === "string" && (data[0] === CONTROL || data[0] === ESCAPE) ? ESCAPE + data : data;
}

/** `control: null` is a control frame this version does not know. */
export function decodeFrame(raw: Payload): Frame {
  if (typeof raw !== "string") return { data: raw };
  if (raw[0] === ESCAPE) return { data: raw.slice(1) };
  if (raw[0] !== CONTROL) return { data: raw };
  const rest = raw.slice(2);
  if (raw[1] === "i") return { control: { type: "ping", stamp: rest.slice(0, 32) } };
  if (raw[1] === "o") return { control: { type: "pong", stamp: rest.slice(0, 32) } };
  const reason = REASONS.find((r) => r === rest);
  return { control: raw[1] === "b" && reason ? { type: "bye", reason } : null };
}
