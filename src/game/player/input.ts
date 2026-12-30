import { standsFor, type Layout } from "../data/binds";

export type Action =
  | "fire" | "aim" | "trick" | "jump" | "dash" | "slide" | "reload" | "spell1" | "spell2" | "skill" | "flare" | "use" | "swap" | "w1" | "w2" | "perks" | "map"
  | "up" | "down" | "left" | "right" | "pick1" | "pick2" | "pick3" | "pick4" | "reroll" | "build" | "core" | "infuse" | "recall" | "ping" | "other";

const KEYS: Record<string, Action[]> = {
  KeyW: ["up"], ArrowUp: ["up"], KeyS: ["down"], ArrowDown: ["down"], KeyA: ["left"], ArrowLeft: ["left"], KeyD: ["right"], ArrowRight: ["right"],
  Space: ["jump"], ShiftLeft: ["dash"], ShiftRight: ["dash"], KeyC: ["slide"], KeyR: ["reload", "reroll"], KeyQ: ["spell1"], KeyE: ["spell2"],
  KeyV: ["skill"], KeyG: ["flare", "core"], KeyF: ["use"], KeyX: ["swap"], Digit1: ["w1", "pick1"], Digit2: ["w2", "pick2"], Digit3: ["pick3"], Tab: ["perks"], KeyM: ["map"],
  Mouse0: ["fire"], Mouse1: ["skill"], Mouse2: ["trick"], Mouse3: ["aim"],
  // Only the lighthouse battle listens to these.
  Digit4: ["pick4"], KeyB: ["build"], KeyH: ["infuse"], KeyT: ["recall"], KeyZ: ["other"], KeyN: ["ping"],
};

/** What an open window answers to. */
const WINDOW: ReadonlySet<Action> = new Set<Action>(["use", "perks", "reroll"]);

/** Keyboard and mouse state with edge detection; mouse deltas accumulate between frames. */
export class Input {
  private readonly held = new Set<Action>();
  private readonly pressed = new Set<Action>();
  dx = 0;
  dy = 0;
  locked = false;
  private layout: Layout = {};
  onLock: (locked: boolean) => void = () => {};
  onEscape: () => void = () => {};
  onLockFailed: () => void = () => {};
  private readonly off: (() => void)[] = [];

  constructor(private readonly el: HTMLElement) {
    const on = <K extends keyof DocumentEventMap>(t: K, f: (e: DocumentEventMap[K]) => void) => {
      document.addEventListener(t, f);
      this.off.push(() => document.removeEventListener(t, f));
    };
    on("keydown", (e) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.code === "Escape" && !this.locked) this.onEscape();
      const a = this.actions(e.code);
      if (!a) return;
      if (this.locked || e.code === "Tab" || e.code === "Space" || e.code.startsWith("Arrow")) e.preventDefault();
      if (e.repeat) return;
      for (const x of a) this.press(x);
    });
    on("keyup", (e) => this.actions(e.code)?.forEach((x) => this.held.delete(x)));
    on("mousedown", (e) => {
      if (!this.locked) {
        // In an open window the left button belongs to the page; the others may still close it or deal new cards.
        const own = e.button ? this.actions(`Mouse${e.button}`)?.filter((x) => WINDOW.has(x)) : undefined;
        if (!own?.length) return;
        e.preventDefault();
        for (const x of own) this.pressed.add(x);
        return;
      }
      // The wheel button scrolls and the side ones leave the page.
      if (e.button) e.preventDefault();
      this.actions(`Mouse${e.button}`)?.forEach((x) => this.press(x));
    });
    on("mouseup", (e) => {
      if (e.button > 2 && (this.locked || this.actions(`Mouse${e.button}`))) e.preventDefault();
      this.actions(`Mouse${e.button}`)?.forEach((x) => this.held.delete(x));
    });
    on("mousemove", (e) => {
      if (!this.locked) return;
      // Some browsers emit a huge jump right after locking.
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.dx += e.movementX;
      this.dy += e.movementY;
    });
    on("contextmenu", (e) => e.preventDefault());
    on("pointerlockchange", () => {
      this.locked = document.pointerLockElement === this.el;
      if (!this.locked) this.releaseAll();
      this.onLock(this.locked);
    });
    const wheel = (e: WheelEvent) => {
      if (this.locked && Math.abs(e.deltaY) > 1) this.pressed.add("swap");
    };
    document.addEventListener("wheel", wheel, { passive: true });
    const blur = () => this.releaseAll();
    window.addEventListener("blur", blur);
    this.off.push(() => document.removeEventListener("wheel", wheel), () => window.removeEventListener("blur", blur));
  }

  private actions(code: string): Action[] | undefined {
    return KEYS[standsFor(this.layout, code)];
  }
  setLayout(l: Layout) {
    if (l === this.layout) return;
    this.layout = l;
    this.releaseAll();
  }
  press(a: Action) {
    this.held.add(a);
    this.pressed.add(a);
  }
  release(a: Action) {
    this.held.delete(a);
  }
  releaseAll() {
    this.held.clear();
  }
  down(a: Action) {
    return this.held.has(a);
  }
  hit(a: Action) {
    return this.pressed.has(a);
  }
  endFrame() {
    this.pressed.clear();
    this.dx = this.dy = 0;
  }
  lock() {
    if (this.locked) return;
    // Raw input when the browser has it, normal lock otherwise.
    const p = this.el.requestPointerLock({ unadjustedMovement: true }) as Promise<void> | undefined;
    p?.catch(() => (this.el.requestPointerLock() as Promise<void> | undefined)?.catch(() => this.onLockFailed()));
  }
  unlock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }
  dispose() {
    this.unlock();
    for (const f of this.off) f();
  }
}
