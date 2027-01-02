import type { BoonDef, Tier } from "./data/boons";
import type { ClassId } from "./data/classes";
import type { EnemyId } from "./data/enemies";
import type { PerkDef, Rarity } from "./data/perks";
import type { SpellId } from "./data/spells";
import type { Letter } from "./data/story";
import type { Element, WeaponId } from "./data/weapons";
import type { AbyssUi } from "./player/abyss";
import type { PowerUi } from "./player/island";
import type { Lesson } from "./player/lessons";
import type { Reading } from "./player/meter";
import type { Share } from "./player/tally";
import type { Spoken } from "./story";
import type { LobbyPlayer, Phase, RunResult } from "./sim/protocol";
import type { CrewState } from "../lib/platform";
import type { HostPlace } from "../net/crew";
import type { LinkState, RoomInfo } from "../net/types";

export type Screen = "boot" | "menu" | "lobby" | "game" | "end";
export type Modal = "none" | "perks" | "trophy" | "letter" | "shop" | "camp" | "pause" | "bot" | "font";
export type CampTab = "bench" | "rack" | "mirror";

export interface Toast {
  id: number;
  text: string;
  sub?: string;
  tone: "info" | "good" | "bad" | "gold";
}
export interface ShopItem {
  kind: "perk" | "spare" | "reroll";
  perk?: PerkDef;
  price: number;
  sold: boolean;
}
/** A weapon with the seal of the master, for one run. */
export interface Trophy {
  id: WeaponId;
  seal: Element;
}
export interface HudUi {
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  ammo: number;
  mag: number;
  reloading: number;
  weapon: WeaponId;
  other: WeaponId;
  charge: number;
  spells: { id: SpellId; cd: number; max: number }[];
  skill: { cls: ClassId; cd: number; max: number; active: number; pips: { n: number; max: number } | null };
  dashes: number;
  maxDashes: number;
  dashFill: number;
  trick: { cls: ClassId; k: number; cd: number; on: boolean };
  sparks: number;
  parts: number;
  /** The damage counter of the range. */
  meter: Reading | null;
  level: number;
  xp: number;
  time: number;
  threat: number;
  phase: Phase;
  beacons: number[];
  lock: { left: number; all: number } | null;
  active: number;
  boss: { type: EnemyId; hp: number } | null;
  picks: number;
  prompt: { text: string; hold: number; bad?: boolean } | null;
  down: { t: number; spare: boolean; dead: boolean } | null;
  team: { slot: number; name: string; color: number; hp: number; down: boolean; dead: boolean }[];
  objective: string;
  quest: { name: string; todo: string; count: string; k: number; t: number } | null;
  power: PowerUi | null;
  abyss: AbyssUi | null;
  seal: Element | null;
  hint: Lesson | null;
}
export interface UiState {
  screen: Screen;
  modal: Modal;
  loading: number;
  loadingText: string;
  /** How much of the new place is ready to be drawn, 0 to 1; null when all of it is. */
  wait: number | null;
  /** The opening film is on, over the menu. */
  intro: boolean;
  /** The title painting covers the island behind the menu. */
  title: boolean;
  hud: HudUi | null;
  toasts: Toast[];
  banner: { id: number; title: string; sub: string; tone: "stage" | "boss" | "good" } | null;
  /** The squad has just grown to this level. */
  grown: { id: number; level: number } | null;
  cards: { list: PerkDef[]; floor: Rarity; title: string; style: boolean; tier: Tier | null; rerolls: number; left: number } | null;
  trophy: { list: Trophy[]; left: number } | null;
  letter: Letter | null;
  /** What the font can clean; it sanctifies only one gift. */
  font: { list: BoonDef[]; fresh: Record<string, number>; price: number; sparks: number; spent: boolean } | null;
  camp: CampTab;
  /** What is being said right now. */
  line: Spoken | null;
  shop: { items: ShopItem[]; sparks: number } | null;
  build: { perk: PerkDef; n: number }[];
  /** `code` is what a friend has to type, whichever place keeps the room. */
  lobby: { players: LobbyPlayer[]; difficulty: number; code: string; place: HostPlace; isHost: boolean; mySlot: number; inRun: boolean } | null;
  /** Open crews on the site. */
  rooms: RoomInfo[] | null;
  /** Open crews on this PC's networks; stays null in a browser. */
  nearby: RoomInfo[] | null;
  /** The crew that this PC hosts, with its invite codes; null for guests, on the site and in a browser. */
  crew: CrewState | null;
  /** A client's route to the host; null for the host and alone. */
  link: LinkState | null;
  busy: string;
  error: string;
  locked: boolean;
  /** The big map covers the screen. */
  map: boolean;
  end: (RunResult & { embers: number; xp: number; parts: number; levelUp: number; light: number; points: number; /** The dawn of the plot this victory brought. */ dawn: number; names: { slot: number; name: string; color: number; kills: number }[]; dealt: Share[]; /** The night this victory opened, by name. */ night: string; /** Weapons that grew in the run. */ mastery: { id: WeaponId; level: number }[] }) | null;
  profileRev: number;
}

export class Store {
  private listeners = new Set<() => void>();
  state: UiState = {
    screen: "boot", modal: "none", loading: 0, loadingText: "Разжигаем фонари", wait: null, intro: false, title: true, hud: null, toasts: [], banner: null, grown: null, cards: null, trophy: null, letter: null, font: null, camp: "bench", line: null, shop: null,
    build: [], lobby: null, rooms: null, nearby: null, crew: null, link: null, busy: "", error: "", locked: false, map: false, end: null, profileRev: 0,
  };
  readonly get = () => this.state;
  readonly subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => {
      this.listeners.delete(f);
    };
  };
  set(p: Partial<UiState>) {
    this.state = { ...this.state, ...p };
    for (const f of this.listeners) f();
  }
}
