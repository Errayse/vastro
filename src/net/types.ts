/** Transport contract between the game and the network layer. */
export type Payload = ArrayBuffer | string;

export interface NetEvents {
  onPeerJoin?(peerId: string): void;
  onPeerLeave?(peerId: string): void;
  /** `peerId` is "host" for messages a client receives. */
  onMessage(peerId: string, data: Payload): void;
  /** The session is over: host left, connection lost, room closed. Fired once. */
  onClosed(reason: string): void;
}

export interface RoomMeta {
  name: string;
  isPublic: boolean;
  players: number;
  stage: number;
  inRun: boolean;
}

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
  send(data: Payload, reliable: boolean): void;
  close(): void;
}

export type HostRoom = (meta: RoomMeta, events: NetEvents) => Promise<HostNet>;
export type JoinRoom = (code: string, events: NetEvents) => Promise<ClientNet>;
export type ListRooms = () => Promise<RoomInfo[]>;
