import type { ClassId } from "./data/classes";
import type { EnemyId } from "./data/enemies";
import type { PerkDef, Rarity } from "./data/perks";
import type { SpellId } from "./data/spells";
import type { Letter, Speaker } from "./data/story";
import type { Element, WeaponId } from "./data/weapons";
import type { PowerUi } from "./player/island";
import type { LobbyPlayer, Phase, RunResult } from "./sim/protocol";
import type { LinkState, RoomInfo } from "../net/types";

export type Screen = "boot" | "menu" | "lobby" | "game" | "end";
export type Modal = "none" | "perks" | "trophy" | "letter" | "shop" | "pause";

export interface Toast {
  id: number;
  text: string;
  sub?: string;
  tone: "info" | "good" | "bad" | "gold";
}
export interface ShopItem {
  kind: "perk" | "heal" | "reroll";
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
  hook: number;
  sparks: number;
  level: number;
  xp: number;
  time: number;
  threat: number;
  phase: Phase;
  beacons: number[];
  active: number;
  boss: { type: EnemyId; hp: number } | null;
  picks: number;
  prompt: { text: string; hold: number; bad?: boolean } | null;
  down: { t: number; spare: boolean; dead: boolean } | null;
  team: { slot: number; name: string; color: number; hp: number; down: boolean; dead: boolean }[];
  objective: string;
  quest: { name: string; todo: string; count: string; k: number; t: number } | null;
  power: PowerUi | null;
  seal: Element | null;
  hint: string;
}
export interface UiState {
  screen: Screen;
  modal: Modal;
  loading: number;
  loadingText: string;
  hud: HudUi | null;
  toasts: Toast[];
  banner: { id: number; title: string; sub: string; tone: "stage" | "boss" | "good" } | null;
  cards: { list: PerkDef[]; floor: Rarity; title: string; style: boolean; rerolls: number; left: number } | null;
  trophy: { list: Trophy[]; left: number } | null;
  letter: Letter | null;
  /** What is being said right now. */
  line: { id: string; who: Speaker; text: string } | null;
  shop: { items: ShopItem[]; sparks: number } | null;
  build: { perk: PerkDef; n: number }[];
  lobby: { players: LobbyPlayer[]; difficulty: number; code: string; isHost: boolean; mySlot: number; inRun: boolean } | null;
  rooms: RoomInfo[] | null;
  /** A client's route to the host; null for the host and alone. */
  link: LinkState | null;
  busy: string;
  error: string;
  locked: boolean;
  /** The big map covers the screen. */
  map: boolean;
  end: (RunResult & { embers: number; xp: number; levelUp: number; names: { slot: number; name: string; color: number; kills: number }[] }) | null;
  profileRev: number;
}

export class Store {
  private listeners = new Set<() => void>();
  state: UiState = {
    screen: "boot", modal: "none", loading: 0, loadingText: "Разжигаем фонари", hud: null, toasts: [], banner: null, cards: null, trophy: null, letter: null, line: null, shop: null,
    build: [], lobby: null, rooms: null, link: null, busy: "", error: "", locked: false, map: false, end: null, profileRev: 0,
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
