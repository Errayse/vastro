import { pc } from "../lib/platform";
import { codePlace, DEFAULT_PLACE, setHostPlace, type HostPlace } from "../net/crew";
import type { LinkState } from "../net/types";
import { seatsOf, type Format, type Team } from "./data";
import { ArenaMatch, type Stage } from "./match";
import type { HostMsg, Room } from "./protocol";
import { ArenaClient, ArenaHost, openBattles, sameLand, shouldMove, type ArenaMe, type ArenaSession, type HostOptions } from "./session";
import { ArenaStore } from "./store";

/** What the battle needs from the game around it. */
export interface ArenaHome {
  stage(): Stage;
  me(): ArenaMe;
  /** Clears the menu island away, and brings it back. */
  hide(): void;
  back(): void;
  /** Codes of a room that this PC keeps, for friends to type. */
  invite(): string;
}

/** Seconds between looks for other players who wait alone. */
const LOOK_AGAIN = 4;
/** Whoever is about to start does not leave for another room. */
const SETTLED = 7;

/** The lighthouse battle from its menu to its last second. */
export class Arena {
  readonly store = new ArenaStore();
  match: ArenaMatch | null = null;
  session: ArenaSession | null = null;
  private room: Room | null = null;
  private place: HostPlace = DEFAULT_PLACE;
  private entered = "";
  /** Grows with every session begun or left, so a slow connection cannot pull the player out of what came after. */
  private turn = 0;
  private quick = false;
  private lookT = 0;
  private looking = false;

  constructor(private readonly home: ArenaHome) {}

  get live() {
    return this.match !== null;
  }
  /** Nobody else shares this match, so it may stand still. */
  get paused() {
    const { modal } = this.store.state;
    const mine = this.match !== null && this.session instanceof ArenaHost && this.session.alone && !this.session.code;
    // Nor may the foes go ahead while the player still looks at the loading screen.
    return mine && ((modal !== "none" && modal !== "end") || this.home.stage().view.busy);
  }

  openMenu() {
    this.store.set({ screen: "menu", error: "", busy: "" });
  }
  closeMenu() {
    this.leave();
    this.store.set({ screen: "off", error: "" });
  }

  private readonly events = {
    onMsg: (m: HostMsg) => this.onMsg(m),
    onSnap: (s: Parameters<ArenaMatch["onSnap"]>[0]) => this.match?.onSnap(s),
    onClosed: (reason: string) => this.onClosed(reason),
    onLink: (link: LinkState) => this.store.set({ link }),
  };

  /** Runs a step that may take long; a newer step calls it off. */
  private async begin(busy: string, make: () => Promise<ArenaSession>): Promise<boolean> {
    this.drop();
    const { turn } = this;
    this.store.set({ busy, error: "" });
    try {
      const s = await make();
      if (turn !== this.turn) {
        s.close();
        return false;
      }
      this.session = s;
      this.store.set({ busy: "", isHost: s.isHost, slot: s.slot });
      return true;
    } catch (e) {
      if (turn === this.turn) this.store.set({ busy: "", error: e instanceof Error ? e.message : "Не удалось начать битву" });
      return false;
    }
  }

  // --- rooms ----------------------------------------------------------------

  /** A match with the computer on this machine only. */
  async solo(format: Format, even = true) {
    this.quick = false;
    if (!(await this.begin("Готовим поле", () => this.host({ format, bots: true, even, quick: false, open: null })))) return;
    (this.session as ArenaHost).start();
  }
  private host(o: HostOptions) {
    return ArenaHost.open(this.home.me(), o, this.events);
  }
  async create(format: Format, open: "public" | "code", place: HostPlace = DEFAULT_PLACE) {
    this.quick = false;
    this.place = place;
    setHostPlace(place);
    if (await this.begin("Открываем комнату", () => this.host({ format, bots: true, even: true, quick: false, open }))) this.store.set({ screen: "room", format, code: this.invite() });
  }
  async join(code: string) {
    this.quick = false;
    this.entered = code.trim().toUpperCase();
    this.place = codePlace(code);
    if (await this.begin("Входим в комнату", () => ArenaClient.open(this.entered, this.home.me(), this.events))) this.store.set({ screen: "room", code: this.entered });
  }

  /** Looks for a match of this size: enters an open one or waits for others in its own. */
  async search(format: Format) {
    this.drop();
    this.store.set({ screen: "search", format, room: null, error: "", busy: "Ищем открытые битвы" });
    setHostPlace("site");
    this.place = "site";
    const { turn } = this;
    try {
      for (const r of (await openBattles(format)).slice(0, 3)) {
        if (turn !== this.turn) return;
        if (await this.enter(r.code)) return;
      }
    } catch {
      if (turn !== this.turn) return;
      this.store.set({ busy: "", screen: "menu", error: "Сервер поиска не отвечает. Проверь интернет или сыграй с ботами." });
      return;
    }
    if (turn !== this.turn) return;
    await this.wait(format);
  }
  /** Tries one found room; a failure is not an error, the search goes on. */
  private async enter(code: string): Promise<boolean> {
    const { turn } = this;
    try {
      const s = await ArenaClient.open(code, this.home.me(), this.events);
      if (turn !== this.turn) {
        s.close();
        return true;
      }
      this.session?.close();
      this.session = s;
      this.quick = true;
      this.store.set({ busy: "", isHost: false, slot: s.slot, screen: "search" });
      return true;
    } catch {
      return turn !== this.turn;
    }
  }
  private async wait(format: Format) {
    this.quick = true;
    this.lookT = LOOK_AGAIN;
    const ok = await this.begin("Собираем битву", () => this.host({ format, bots: true, even: true, quick: true, open: "public" }));
    if (ok) this.store.set({ screen: "search" });
    else if (this.store.state.error) this.store.set({ screen: "menu" });
  }
  /** Players who wait alone in different rooms come together. */
  private async lookAround(host: ArenaHost) {
    this.looking = true;
    const { turn } = this;
    try {
      const other = (await openBattles(host.room.format)).find((r) => r.code !== host.code && shouldMove(host.code, r));
      if (other && turn === this.turn && host.alone && !host.sim && host.room.start > SETTLED) {
        const s = await ArenaClient.open(other.code, this.home.me(), this.events);
        // Somebody may have come, or the match may have begun, while the door was opening.
        if (turn !== this.turn || !host.alone || host.sim) s.close();
        else {
          this.turn++;
          host.close();
          this.session = s;
          this.store.set({ isHost: false, slot: s.slot });
        }
      }
    } catch {
      // The other room is gone; ours is still open.
    }
    this.looking = false;
  }

  private invite() {
    if (this.place === "site") return this.session?.code ?? "";
    return this.session?.isHost ? this.home.invite() : this.entered;
  }
  setRoom(p: Partial<Pick<Room, "format" | "bots" | "even">>) {
    if (this.session instanceof ArenaHost) this.session.setRoom(p);
  }
  setSide(team: Team) {
    this.session?.send({ k: "side", team });
  }
  /** The player has chosen another hero or name. */
  refreshMe() {
    if (this.session && !this.match) this.session.setMe(this.home.me());
  }
  kick(slot: number) {
    if (this.session instanceof ArenaHost) this.session.kick(slot);
  }
  start() {
    if (this.session instanceof ArenaHost) this.session.start();
  }

  // --- the match ------------------------------------------------------------

  private onMsg(m: HostMsg) {
    switch (m.k) {
      case "welcome":
        this.store.set({ slot: m.slot });
        return;
      case "room":
        this.room = m.room;
        this.match?.setSeats(m.room.seats);
        this.store.set({ room: m.room, format: m.room.format, code: this.invite(), slot: this.session?.slot ?? 0 });
        return;
      case "start": {
        const map = sameLand(m.seed, m.sum);
        if (!map || !this.session) {
          this.onClosed("Остров у вас и у хоста вышел разным. Обновите игру до одной версии.");
          return;
        }
        this.endMatch(false);
        this.home.hide();
        this.store.set({ screen: "match", modal: "none", end: null, match: null, busy: "" });
        this.match = new ArenaMatch(this.home.stage(), map, this.session, m.seats, this.store);
        this.home.stage().input.lock();
        return;
      }
      case "end": {
        const mine = m.seats.find((s) => s.slot === this.session?.slot);
        this.store.set({ modal: "end", map: false, end: { won: mine?.team === m.winner, team: m.winner, time: m.time, scores: m.scores, seats: m.seats } });
        this.match?.finish(mine?.team === m.winner);
        this.home.stage().input.unlock();
        return;
      }
      default:
        this.match?.onMsg(m);
    }
  }

  onLock(locked: boolean) {
    if (!locked && this.match && this.store.state.modal === "none" && !document.hidden) this.store.set({ modal: "pause", map: false });
  }
  onEscape() {
    const { modal } = this.store.state;
    if (this.match && (modal === "pause" || modal === "shop")) this.match.closeModal();
  }

  /** Every frame, in the menus as well. */
  update(dt: number) {
    const s = this.session;
    s?.update(this.paused ? 0 : dt);
    if (!(s instanceof ArenaHost) || !this.quick || s.sim || this.looking) return;
    if (!s.alone || s.room.start < SETTLED || (this.lookT -= dt) > 0) return;
    this.lookT = LOOK_AGAIN;
    void this.lookAround(s);
  }

  private endMatch(back: boolean) {
    if (!this.match) return;
    this.match.dispose();
    this.match = null;
    this.store.set({ match: null, end: null, modal: "none", map: false, feed: [], banner: null, note: null });
    if (back) this.home.back();
  }
  /** After the end: people who came by a code gather in their room again. */
  toRoom() {
    if (!this.session?.code || this.quick) {
      this.toMenu();
      return;
    }
    if (this.session instanceof ArenaHost) this.session.toRoom();
    this.endMatch(true);
    this.store.set({ screen: "room" });
  }
  toMenu() {
    this.leave();
    this.store.set({ screen: "menu" });
  }
  again() {
    const { format, quick } = this;
    this.leave();
    if (quick) void this.search(format);
    else void this.solo(format, this.room?.even ?? true);
  }
  private get format() {
    return this.store.state.format;
  }
  /** Whether this match came from the search. */
  get found() {
    return this.quick;
  }
  get full() {
    return this.room ? this.room.seats.filter((s) => s.who === "human").length >= seatsOf(this.room.format) : false;
  }

  private onClosed(reason: string) {
    // The result stays on the screen when the host has already left.
    if (this.match && this.store.state.modal === "end") {
      this.drop();
      this.store.set({ code: "" });
      return;
    }
    const searching = this.quick && !this.match && this.store.state.screen === "search";
    const { format } = this;
    this.leave();
    // The one who kept the found room has left before the start: look on.
    if (searching) void this.search(format);
    else this.store.set({ screen: "menu", error: reason });
  }

  private drop() {
    this.turn++;
    this.session?.close();
    this.session = null;
    this.room = null;
  }
  leave() {
    this.drop();
    this.quick = false;
    this.endMatch(true);
    this.store.set({ room: null, busy: "", link: null, code: "" });
  }
  /** The PC app has learned new addresses of this machine. */
  refreshInvite() {
    if (this.session) this.store.set({ code: this.invite() });
  }
  readonly inApp = !!pc;
}
