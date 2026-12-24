export type EnemyId = "shade" | "moth" | "mourner" | "wick" | "brute" | "mothqueen" | "ringer" | "eclipse";
export const ENEMY_IDS: readonly EnemyId[] = ["shade", "moth", "mourner", "wick", "brute", "mothqueen", "ringer", "eclipse"];

export interface EnemyDef {
  id: EnemyId;
  name: string;
  hp: number;
  speed: number;
  dmg: number;
  /** Body capsule: radius, total height; origin at the feet or at the centre for flyers. */
  r: number;
  h: number;
  /** Weak spot sphere relative to the origin, z is forward. */
  weak: { y: number; z: number; r: number };
  flying: boolean;
  boss: boolean;
  xp: number;
  sparks: number;
  /** Director price. */
  cost: number;
  minThreat: number;
  color: number;
}

export const ENEMIES: Record<EnemyId, EnemyDef> = {
  shade: { id: "shade", name: "Шорох", hp: 46, speed: 9.2, dmg: 11, r: 0.6, h: 1.1, weak: { y: 0.8, z: 0.45, r: 0.3 }, flying: false, boss: false, xp: 5, sparks: 1, cost: 1, minThreat: 0, color: 0x57e6ff },
  wick: { id: "wick", name: "Фитилеед", hp: 32, speed: 10.5, dmg: 32, r: 0.6, h: 1.2, weak: { y: 1.1, z: 0.1, r: 0.32 }, flying: false, boss: false, xp: 6, sparks: 1, cost: 1.6, minThreat: 1.2, color: 0xff5fae },
  moth: { id: "moth", name: "Моль", hp: 38, speed: 8.5, dmg: 10, r: 0.75, h: 0.9, weak: { y: 0.1, z: 0.35, r: 0.32 }, flying: true, boss: false, xp: 6, sparks: 1, cost: 1.5, minThreat: 0.5, color: 0xff6fe0 },
  mourner: { id: "mourner", name: "Плакальщик", hp: 95, speed: 4.6, dmg: 15, r: 0.7, h: 2.3, weak: { y: 1.95, z: 0.15, r: 0.34 }, flying: false, boss: false, xp: 12, sparks: 2, cost: 3, minThreat: 0.9, color: 0x6fd8ff },
  brute: { id: "brute", name: "Глыба", hp: 480, speed: 5.4, dmg: 34, r: 1.25, h: 3.3, weak: { y: 2.3, z: 0.8, r: 0.6 }, flying: false, boss: false, xp: 34, sparks: 6, cost: 9, minThreat: 1.8, color: 0x58f0ff },
  mothqueen: { id: "mothqueen", name: "Мать Моли", hp: 5200, speed: 13, dmg: 28, r: 2.6, h: 4, weak: { y: 0.6, z: 2.6, r: 1.1 }, flying: true, boss: true, xp: 260, sparks: 60, cost: 0, minThreat: 0, color: 0xff6fe0 },
  ringer: { id: "ringer", name: "Звонарь", hp: 7600, speed: 6.2, dmg: 38, r: 2.2, h: 9, weak: { y: 7.6, z: 0.5, r: 1.35 }, flying: false, boss: true, xp: 340, sparks: 80, cost: 0, minThreat: 0, color: 0xff7ad0 },
  eclipse: { id: "eclipse", name: "Затмение", hp: 10500, speed: 7, dmg: 34, r: 4, h: 8, weak: { y: 0, z: 3.2, r: 1.7 }, flying: true, boss: true, xp: 500, sparks: 120, cost: 0, minThreat: 0, color: 0xffb03c },
};

export const STAGE_BOSS: readonly EnemyId[] = ["mothqueen", "ringer", "eclipse"];

export const BOSS_TITLES: Partial<Record<EnemyId, string>> = {
  mothqueen: "Та, что летит на последний свет",
  ringer: "Он отбивает час, которого больше нет",
  eclipse: "Веко над мёртвой звездой",
};
