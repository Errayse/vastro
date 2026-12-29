import type { LinkState } from "../net/types";
import type { AbilityKey, ArmId, BUILDABLE, Core, Format, RankKey, StatKey, Team } from "./data";
import type { Room, Score, Seat } from "./protocol";

export type ArenaScreen = "off" | "menu" | "search" | "room" | "match";
export type ArenaModal = "none" | "pause" | "shop" | "end";
export type Buildable = (typeof BUILDABLE)[number];

export interface FeedLine {
  id: number;
  text: string;
  team: Team | null;
}
export interface MatchUi {
  time: number;
  slot: number;
  team: Team;
  seats: Seat[];
  scores: Score[];
  /** Slots of heroes that are down now. */
  down: number[];
  hp: number;
  max: number;
  shield: number;
  dash: number;
  level: number;
  xp: number;
  next: number;
  points: number;
  sparks: number;
  brass: number;
  income: number;
  ranks: Record<RankKey, number>;
  stats: Record<StatKey, number>;
  cores: Core[];
  /** Which of the carried cores G and H use. */
  coreAt: number;
  infuse: { core: Core; n: number } | null;
  cd: Record<AbilityKey, number>;
  cdMax: Record<AbilityKey, number>;
  arm: ArmId;
  other: ArmId;
  ammo: number;
  mag: number;
  reloading: number;
  respawn: number;
  recall: number;
  stunned: boolean;
  shop: boolean;
  /** Health of both main lighthouses. */
  homes: [number, number];
  besieged: [boolean, boolean];
  land: [number, number];
  capture: { k: number; mine: boolean; text: string } | null;
  prompt: { key: string; text: string; bad: boolean }[];
  build: { kind: Buildable; why: string | null } | null;
  goal: string;
  hour: boolean;
}
export interface ArenaUi {
  screen: ArenaScreen;
  modal: ArenaModal;
  busy: string;
  error: string;
  format: Format;
  room: Room | null;
  slot: number;
  isHost: boolean;
  /** Where friends may enter; empty while nobody can. */
  code: string;
  link: LinkState | null;
  match: MatchUi | null;
  map: boolean;
  feed: FeedLine[];
  banner: { id: number; title: string; sub: string; tone: "stage" | "boss" | "good" } | null;
  note: { id: number; text: string } | null;
  end: { won: boolean; team: Team; time: number; scores: Score[]; seats: Seat[] } | null;
}

export class ArenaStore {
  private readonly listeners = new Set<() => void>();
  state: ArenaUi = {
    screen: "off", modal: "none", busy: "", error: "", format: "5x5", room: null, slot: 0, isHost: false, code: "", link: null, match: null, map: false, feed: [], banner: null, note: null, end: null,
  };
  readonly get = () => this.state;
  readonly subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => {
      this.listeners.delete(f);
    };
  };
  set(p: Partial<ArenaUi>) {
    this.state = { ...this.state, ...p };
    for (const f of this.listeners) f();
  }
}
