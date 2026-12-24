import type { Element } from "./weapons";

export type SpellId = "fire" | "frost" | "chain" | "swarm" | "well" | "dome";

export interface SpellDef {
  id: SpellId;
  name: string;
  desc: string;
  element: Element;
  cd: number;
  dmg: number;
  radius: number;
  duration: number;
  cost: number;
  glyph: string;
}

export const SPELLS: Record<SpellId, SpellDef> = {
  fire: {
    id: "fire", name: "Вспышка", glyph: "fire", element: "fire", cd: 6.5, dmg: 120, radius: 6.2, duration: 0, cost: 0,
    desc: "Огненный шар. Взрывается и поджигает всё вокруг.",
  },
  frost: {
    id: "frost", name: "Иней", glyph: "frost", element: "frost", cd: 10, dmg: 55, radius: 12, duration: 2.6, cost: 0,
    desc: "Ледяная волна от тебя во все стороны. Замораживает.",
  },
  chain: {
    id: "chain", name: "Гроза", glyph: "chain", element: "shock", cd: 8.5, dmg: 85, radius: 32, duration: 0, cost: 150,
    desc: "Молния бьёт до восьми врагов по цепочке.",
  },
  swarm: {
    id: "swarm", name: "Светляки", glyph: "swarm", element: "light", cd: 9.5, dmg: 30, radius: 1.6, duration: 0, cost: 260,
    desc: "Двенадцать самонаводящихся огоньков.",
  },
  well: {
    id: "well", name: "Колодец", glyph: "well", element: "void", cd: 13, dmg: 30, radius: 10, duration: 4.5, cost: 400,
    desc: "Сгусток тяготения стягивает врагов в одну точку.",
  },
  dome: {
    id: "dome", name: "Купол рассвета", glyph: "dome", element: "light", cd: 21, dmg: 0, radius: 7.5, duration: 8, cost: 540,
    desc: "Лечит своих, гасит вражеские снаряды, +20% к урону внутри.",
  },
};
export const SPELL_IDS = Object.keys(SPELLS) as SpellId[];

export type ReactionId = "steam" | "shatter" | "overload" | "singularity";
export const REACTIONS: Record<ReactionId, { name: string; color: number; dmg: number; radius: number }> = {
  steam: { name: "ПАРОВОЙ ВЗРЫВ", color: 0xffc9a8, dmg: 65, radius: 4 },
  shatter: { name: "РАСКОЛ", color: 0xa8d8ff, dmg: 110, radius: 1.5 },
  overload: { name: "ПЕРЕГРУЗКА", color: 0xffa0f0, dmg: 55, radius: 5.5 },
  singularity: { name: "СИНГУЛЯРНОСТЬ", color: 0xff70e0, dmg: 90, radius: 6.5 },
};
