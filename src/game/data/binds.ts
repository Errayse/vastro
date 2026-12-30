/** What a player can put on another key, with the key it starts on. */
export const BINDS = [
  { id: "up", name: "Вперёд", key: "KeyW" },
  { id: "left", name: "Влево", key: "KeyA" },
  { id: "down", name: "Назад", key: "KeyS" },
  { id: "right", name: "Вправо", key: "KeyD" },
  { id: "jump", name: "Прыжок, дважды в воздухе", key: "Space" },
  { id: "dash", name: "Рывок", key: "ShiftLeft" },
  { id: "slide", name: "Подкат", key: "KeyC" },
  { id: "fire", name: "Огонь", key: "Mouse0" },
  { id: "aim", name: "Прицелиться", key: "Mouse3" },
  { id: "trick", name: "Приём героя, блок в битве", key: "Mouse2" },
  { id: "spell1", name: "Первое заклинание", key: "KeyQ" },
  { id: "spell2", name: "Второе заклинание", key: "KeyE" },
  { id: "skill", name: "Способность героя", key: "KeyV" },
  { id: "reload", name: "Перезарядка", key: "KeyR" },
  { id: "swap", name: "Сменить оружие", key: "KeyX" },
  { id: "flare", name: "Факел в бездне, сердечник в битве", key: "KeyG" },
  { id: "use", name: "Действие", key: "KeyF" },
  { id: "perks", name: "Выбор осколков", key: "Tab" },
  { id: "map", name: "Карта", key: "KeyM" },
  { id: "build", name: "Строить", key: "KeyB" },
  { id: "infuse", name: "Сердечник в оружие", key: "KeyH" },
  { id: "other", name: "Другой сердечник", key: "KeyZ" },
  { id: "recall", name: "Вернуться на базу", key: "KeyT" },
  { id: "ping", name: "Метка для своих", key: "KeyN" },
] as const;
export type Bind = (typeof BINDS)[number]["id"];
/** Only the lighthouse battle listens to these. */
export const BATTLE_BINDS: readonly Bind[] = ["build", "infuse", "other", "recall", "ping"];

/**
 * The player's layout: a pressed key and the standard key it stands for.
 * Keys only ever trade places, so no action is lost and no key does two jobs.
 */
export type Layout = Readonly<Record<string, string>>;

const HOME = Object.fromEntries(BINDS.map((b) => [b.id, b.key])) as Record<Bind, string>;

/** The standard key that a pressed one stands for. */
export const standsFor = (l: Layout, code: string): string => (Object.hasOwn(l, code) ? l[code] : code);
/** The key to press for an action. */
export const keyOf = (l: Layout, id: Bind): string => Object.keys(l).find((k) => l[k] === HOME[id]) ?? HOME[id];

/** Puts an action on a key; whatever was there moves to the key this action leaves. */
export function rebind(l: Layout, id: Bind, code: string): Layout {
  const from = keyOf(l, id);
  if (from === code) return l;
  const next: Record<string, string> = { ...l, [code]: HOME[id], [from]: standsFor(l, code) };
  for (const k of Object.keys(next)) if (next[k] === k) delete next[k];
  return next;
}

/** A saved layout, or the standard one when the save is broken: a half-read layout could leave no way to walk. */
export function soundLayout(l: unknown): Layout {
  if (!l || typeof l !== "object" || Array.isArray(l)) return {};
  const pairs = Object.entries(l as Record<string, unknown>);
  const good = pairs.every(([k, v]) => typeof v === "string" && canBind(k, true) && canBind(v, true));
  const same = JSON.stringify(pairs.map(([k]) => k).sort()) === JSON.stringify(pairs.map(([, v]) => v).sort());
  return good && same ? (Object.fromEntries(pairs) as Layout) : {};
}

const NAMES: Record<string, string> = {
  Mouse0: "ЛКМ", Mouse1: "СКМ", Mouse2: "ПКМ", Mouse3: "Мышь 4", Mouse4: "Мышь 5", Space: "Пробел", ShiftLeft: "Shift", ShiftRight: "Пр. Shift", ControlLeft: "Ctrl", ControlRight: "Пр. Ctrl",
  ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Backquote: "Ё", Minus: "−", Equal: "=", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/",
  Tab: "Tab", Backspace: "Backspace", Insert: "Insert", Delete: "Delete", Home: "Home", End: "End", PageUp: "PgUp", PageDown: "PgDn", IntlBackslash: "\\",
  NumpadAdd: "Num +", NumpadSubtract: "Num −", NumpadMultiply: "Num *", NumpadDivide: "Num /", NumpadDecimal: "Num .",
};
export const keyName = (code: string): string => NAMES[code] ?? code.replace(/^Key|^Digit/, "").replace(/^Numpad/, "Num ");
/** What to print next to an action. */
export const label = (l: Layout, id: Bind): string => keyName(keyOf(l, id));
/** The four walking keys as one word when they are letters. */
export function walkKeys(l: Layout): string {
  const k = (["up", "left", "down", "right"] as const).map((id) => label(l, id));
  return k.join(k.every((x) => x.length === 1) ? "" : ", ");
}

/** Digits pick cards, Esc opens the pause. In a browser Ctrl with W closes the page, so there it stays free. */
export function canBind(code: string, app: boolean): boolean {
  if (/^Control/.test(code)) return app;
  return Object.hasOwn(NAMES, code) || /^Key[A-Z]$|^Digit[5-90]$|^Numpad\d$/.test(code);
}
