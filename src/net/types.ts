/** Transport contract between the game and the network layer. */
export type Payload = ArrayBuffer | string;

/** How a session travels now: "stalled" means nothing arrives and the link looks for another way. */
export type LinkState = "direct" | "relay" | "stalled";

export interface NetEvents {
  onPeerJoin?(peerId: string): void;
  onPeerLeave?(peerId: string): void;
  /** `peerId` is "host" for messages a client receives. */
  onMessage(peerId: string, data: Payload): void;
  /** For clients only. */
  onLink?(state: LinkState): void;
  /** The session is over: host left, connection lost, room closed. Fired once. */
  onClosed(reason: string): void;
}

export interface RoomMeta {
  name: string;
  isPublic: boolean;
  players: number;
  stage: number;
  inRun: boolean;
  /** Sides of a lighthouse battle, such as "5x5"; absent for a co-op crew. */
  arena?: string;
}

export const CREW_SIZE = 4;
/** How many players a room seats, the host included. */
export const roomSize = (arena?: string | null) => (arena ? Number(arena[0]) + Number(arena[2]) : CREW_SIZE);

export interface RoomInfo extends RoomMeta {
  code: string;
}

export interface HostNet {
  readonly code: string;
  send(peerId: string, data: Payload, reliable: boolean): void;
  broadcast(data: Payload, reliable: boolean, except?: string): void;
  setMeta(meta: Partial<RoomMeta>): void;
  kick(peerId: string): void;
  close(): void;
}

export interface ClientNet {
  readonly id: string;
  /** Smoothed round trip in ms, 0 until measured. */
  readonly rtt: number;
  readonly link: LinkState;
  send(data: Payload, reliable: boolean): void;
  close(): void;
}

export type HostRoom = (meta: RoomMeta, events: NetEvents) => Promise<HostNet>;
export type JoinRoom = (code: string, events: NetEvents) => Promise<ClientNet>;
/** Open co-op crews, or battles of one format. */
export type ListRooms = (arena?: string) => Promise<RoomInfo[]>;
