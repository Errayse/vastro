import type { RoomInfo } from "../net/types";

/** Whether players from the internet can reach the crew on this PC. */
export type InternetState =
  /** The router is being asked; takes up to about ten seconds. */
  | "checking"
  /** The router has opened the port, and `codes.internet` is ready. */
  | "open"
  /** The provider gives this home no address of its own, so nobody can connect from outside. */
  | "cgnat"
  /** No router opened the port by itself. */
  | "no-upnp";

/** The crew that this PC hosts. */
export interface CrewState {
  codes: {
    /** For players on the same network; absent when this PC is on no network. */
    lan?: string;
    /** For everyone else; present only while `internet` is "open". */
    internet?: string;
    /** For players on this PC's other networks, such as Radmin VPN, Hamachi or ZeroTier. */
    other: { network: string; code: string }[];
  };
  internet: InternetState;
}

export type CrewJoin =
  /** `id` names the crew in request paths, `room` is its code there. */
  | { ok: true; id: string; room: string }
  | { ok: false; reason: "bad-code" | "no-answer" | "closed" };

/** Crews without a server: the host's PC runs the room API, see desktop/crew. */
export interface CrewBridge {
  /** Starts a crew on this PC. Players can connect from the moment it resolves; it ends when its room is closed. */
  host(): Promise<{ id: string }>;
  /** Ends the hosted crew, if there is one. */
  close(): Promise<void>;
  /** Reports the hosted crew after every change, and null when it ends. Returns a function that unsubscribes. */
  onChange(cb: (state: CrewState | null) => void): () => void;
  /** Decodes an invite and checks that its PC answers. */
  join(code: string): Promise<CrewJoin>;
  /** Asks all networks of this PC for open crews; takes 0.7 s. The `code` of each one is an invite. */
  nearby(): Promise<RoomInfo[]>;
}

/** What the Windows app adds to the page; see desktop/preload.cjs. */
export interface PcBridge {
  /** Origin of the public site, for links that friends open in a browser. */
  readonly site: string;
  readonly version: string;
  quit(): void;
  setFullscreen(on: boolean): void;
  isFullscreen(): Promise<boolean>;
  /** Also reports changes made with F11 and Alt+Enter. Returns a function that unsubscribes. */
  onFullscreen(cb: (on: boolean) => void): () => void;
  readonly crew: CrewBridge;
}

declare global {
  interface Window {
    vastroPc?: PcBridge;
  }
}

/** Null in a browser and during server rendering. */
export const pc: PcBridge | null = typeof window === "undefined" ? null : (window.vastroPc ?? null);

/** The page's own origin is useless in links on PC, where it is app://vastro. */
export const siteOrigin = (): string => pc?.site ?? window.location.origin;
