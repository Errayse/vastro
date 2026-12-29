import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { CLASSES } from "@/game/data/classes";
import { DEEP_CAP } from "@/game/data/abyss";
import { freePoints, pointsOf, takenBy } from "@/game/data/meta";
import { baseStats, settle } from "@/game/data/perks";
import {
  applyTree, BRANCH_IDS, BRANCHES, EDGES, follow, linesOf, NODES, pathTo, PLANS, POINTS_PER_LEVEL, rooted, spentOn, START, treeOf, UPGRADES, WIDE,
  type NodeDef, type Plan, type UpgradeDef,
} from "@/game/data/tree";
import { clamp } from "@/game/core/util";
import type { Game } from "@/game/game";
import { picture } from "@/lib/files";
import { Art, Lamps } from "./art";
import { Ember } from "./icons";

const R: Record<NodeDef["kind"], number> = { small: 2.8, notable: 4.6, keystone: 5.4, craft: 3.7 };
const KIND: Record<NodeDef["kind"], string> = { small: "Узел", notable: "Большой узел", keystone: "Краеугольный камень", craft: "Ремесло героя" };
/** Half of what the window shows at rest, sideways and up. */
const HX = 146;
const HY = 99;
const plural = (n: number, one: string, few: string, many: string) => {
  const d = n % 10;
  const h = n % 100;
  return h > 10 && h < 15 ? many : d === 1 ? one : d > 1 && d < 5 ? few : many;
};
const points = (n: number) => `${n} ${plural(n, "очко", "очка", "очков")}`;

/** How far out the name of each branch stands: past the notable on its axis. */
const NAME = [94, 100, 101, 101, 100];
const ray = (i: number, r: number) => {
  const a = ((-90 + 72 * i) * Math.PI) / 180;
  return { x: Math.cos(a) * r * WIDE, y: Math.sin(a) * r };
};

/** The web every hero grows on, with a note over the node in question. Totals and ember roots stay folded away until asked for. */
export function Tree({ game }: { game: Game }) {
  const p = game.profile;
  const taken = takenBy(p);
  const owned = useMemo(() => new Set([START[p.cls], ...taken]), [p.cls, taken]);
  const nodes = useMemo(() => treeOf(p.cls), [p.cls]);
  const [sel, setSel] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [cam, setCam] = useState({ x: 0, y: 0, k: 1 });
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState<"hero" | "roots" | null>(null);

  const free = freePoints(p);
  const shown = over ?? sel;
  const node = shown ? NODES.get(shown) : undefined;
  const road = shown && !owned.has(shown) ? pathTo(p.cls, taken, shown) : [];
  const ahead = new Set(road);
  const set = (list: string[], sound: string) => {
    game.audio.play(sound);
    game.updateProfile((q) => { q.passives = { ...q.passives, [q.cls]: list }; });
  };
  /** Takes the node with the whole road to it, or gives it back with everything that hung on it alone. */
  const press = (id: string) => {
    setSel(id);
    if (id === START[p.cls]) return;
    if (owned.has(id)) {
      set(rooted(p.cls, taken.filter((t) => t !== id)), "tree_refund");
      return;
    }
    const way = pathTo(p.cls, taken, id);
    if (!way.length || way.length > free) {
      game.audio.play("denied");
      return;
    }
    set([...taken, ...way], "tree_buy");
  };
  const plan = (it: Plan) => set(follow(p.cls, it, pointsOf(p)), "tree_buy");
  const zoom = (k: number) => setCam((c) => ({ ...c, k: clamp(c.k * k, 1, 3) }));
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    const box = svg.current?.getBoundingClientRect();
    if (!d || !box) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 5) return;
    const s = Math.max((2 * HX) / box.width, (2 * HY) / box.height) / cam.k;
    drag.current = { x: e.clientX, y: e.clientY, moved: true };
    setCam((c) => ({ ...c, x: clamp(c.x - dx * s, -HX, HX), y: clamp(c.y - dy * s, -HY, HY) }));
  };
  const hx = HX / cam.k;
  const hy = HY / cam.k;
  const lost = node && owned.has(node.id) && node.id !== START[p.cls] ? taken.length - rooted(p.cls, taken.filter((t) => t !== node.id)).length : 0;

  // The note stands over its node, under it when there is no room above, and never leaves the window.
  useLayoutEffect(() => {
    const el = tip.current;
    const box = svg.current?.getBoundingClientRect();
    const at = svg.current?.querySelector(`[data-node="${shown}"] .rim`)?.getBoundingClientRect();
    if (!el || !box || !at) return;
    const x = at.x + at.width / 2 - box.x;
    const up = at.y - box.y - el.offsetHeight - 12;
    const left = clamp(x - el.offsetWidth / 2, 0, Math.max(0, box.width - el.offsetWidth));
    el.style.left = `${left}px`;
    el.style.top = `${up >= 0 ? up : Math.min(at.bottom - box.y + 12, box.height - el.offsetHeight)}px`;
    // Too tall for either place: beside the node, so that it is never covered.
    if (up < 0 && at.bottom - box.y + 12 + el.offsetHeight > box.height) el.style.left = `${x + at.width + el.offsetWidth < box.width ? x + at.width : Math.max(0, x - at.width - el.offsetWidth)}px`;
  });

  return (
    <div className="web-wrap">
      <div className="web">
        <svg
          ref={svg} viewBox={`${cam.x - hx} ${cam.y - hy} ${2 * hx} ${2 * hy}`} role="group" aria-label="Дерево прокачки"
          onWheel={(e) => zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15)}
          onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY, moved: false }; }}
          onPointerMove={move} onPointerLeave={() => { drag.current = null; }}
          onClick={() => { if (!drag.current?.moved) setSel(null); }}
          onPointerUp={() => { setTimeout(() => { drag.current = null; }); }}
        >
          <defs>
            {BRANCH_IDS.map((b) => <radialGradient key={b} id={`glow-${b}`}><stop offset="0" stopColor={BRANCHES[b].color} stopOpacity="0.2" /><stop offset="1" stopColor={BRANCHES[b].color} stopOpacity="0" /></radialGradient>)}
            <clipPath id="round" clipPathUnits="objectBoundingBox"><circle cx="0.5" cy="0.5" r="0.5" /></clipPath>
          </defs>
          {BRANCH_IDS.map((b, i) => <ellipse key={b} cx={ray(i, 58).x} cy={ray(i, 58).y} rx={44 * WIDE} ry="44" fill={`url(#glow-${b})`} />)}
          {[25, 45, 63, 84].map((r) => <ellipse key={r} className="web-ring" rx={r * WIDE} ry={r} />)}
          {BRANCH_IDS.map((b, i) => <text key={b} className="web-name" x={ray(i, NAME[i]).x} y={ray(i, NAME[i]).y + (i ? 2 : 0.5)} fill={BRANCHES[b].color}>{BRANCHES[b].name}</text>)}
          {EDGES.map(([a, b]) => {
            const from = NODES.get(a);
            const to = NODES.get(b);
            if (!from || !to || (from.cls ?? to.cls ?? p.cls) !== p.cls) return null;
            const on = owned.has(a) && owned.has(b);
            const next = (ahead.has(a) || owned.has(a)) && (ahead.has(b) || owned.has(b)) && !on;
            return <line key={`${a}-${b}`} x1={from.x} y1={from.y} x2={to.x} y2={to.y} className={on ? "on" : next ? "next" : ""} style={{ "--c": BRANCHES[to.branch].color } as React.CSSProperties} />;
          })}
          {nodes.map((n) => {
            const start = n.id === START[p.cls];
            const r = start ? 5 : R[n.kind];
            const state = owned.has(n.id) ? "on" : ahead.has(n.id) ? (road.length <= free ? "next" : "far") : "shut";
            return (
              <g
                key={n.id} className={`knot knot-${state} knot-${n.kind}`} transform={`translate(${n.x} ${n.y})`} style={{ "--c": BRANCHES[n.branch].color } as React.CSSProperties}
                role="button" tabIndex={0} aria-label={`${n.name}: ${linesOf(n).join(", ")}`} aria-pressed={owned.has(n.id)} data-node={n.id}
                onPointerEnter={() => setOver(n.id)} onPointerLeave={() => setOver(null)} onFocus={() => setSel(n.id)}
                onClick={(e) => { e.stopPropagation(); if (!drag.current?.moved) press(n.id); }}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); press(n.id); } }}
              >
                {n.kind === "keystone" ? <rect className="rim" x={-r} y={-r} width={2 * r} height={2 * r} rx="1" transform="rotate(45)" /> : <circle className="rim" r={r} />}
                <image href={start ? picture(`face_${p.cls}.webp`) : picture(`art/${n.art}.webp`)} x={-r * 0.86} y={-r * 0.86} width={r * 1.72} height={r * 1.72} clipPath="url(#round)" />
              </g>
            );
          })}
        </svg>
        {node && (
          <div ref={tip} className="plate web-tip" role="status" style={{ "--c": BRANCHES[node.branch].color } as React.CSSProperties}>
            <small>{node.id === START[p.cls] ? `Начало пути: ${CLASSES[p.cls].name}` : KIND[node.kind]}</small>
            <b>{node.name}</b>
            <ul>{linesOf(node).map((t) => <li key={t}>{t}</li>)}</ul>
            {road.length > 0 && <em className={road.length > free ? "bad" : ""}>{road.length > free ? `Нужно ${points(road.length)}, есть ${free}` : `Взять за ${points(road.length)}${road.length > 1 ? " вместе с дорогой" : ""}`}</em>}
            {lost > 0 && <em>Нажми, чтобы вернуть {points(lost)}</em>}
          </div>
        )}
        <div className="web-points"><b>{free}</b><span>{plural(free, "свободное очко", "свободных очка", "свободных очков")}<small>+{POINTS_PER_LEVEL} за уровень, до {DEEP_CAP} за свет бездны</small></span></div>
        <div className="web-tools">
          <div className="seg">
            <button aria-pressed={side === "hero"} onClick={() => setSide(side === "hero" ? null : "hero")}>Герой</button>
            <button aria-pressed={side === "roots"} onClick={() => setSide(side === "roots" ? null : "roots")}>Корни</button>
          </div>
          {side === "hero" && <div className="plate web-drawer"><Total cls={p.cls} taken={taken} /></div>}
          {side === "roots" && (
            <div className="plate web-drawer">
              <h3>Корни <span>за угли, для всех героев</span></h3>
              <div className="roots">{UPGRADES.map((u) => <Root key={u.id} game={game} u={u} />)}</div>
              <Uproot game={game} />
            </div>
          )}
        </div>
        <div className="web-zoom"><button className="secondary" aria-label="Ближе" onClick={() => zoom(1.3)}>+</button><button className="secondary" aria-label="Дальше" onClick={() => zoom(1 / 1.3)}>−</button></div>
      </div>
      {p.refund > 0 && <p className="plate web-news">Дерево стало другим. За старое вернулось {p.refund} <Ember /><button className="secondary" onClick={() => game.updateProfile((q) => { q.refund = 0; })}>Понятно</button></p>}
      <div className="plans">
        <h3>Готовые сборки</h3>
        {PLANS.map((it) => <button key={it.id} className="plan" onClick={() => plan(it)}><Art id={it.art} /><b>{it.name}</b><small>{it.desc}. Займёт все очки заново</small></button>)}
        {taken.length > 0 && <button className="secondary" onClick={() => set([], "tree_refund")}>Вернуть все очки</button>}
      </div>
    </div>
  );
}

/** What the hero has with the tree and before cards. */
function Total({ cls, taken }: { cls: keyof typeof CLASSES; taken: readonly string[] }) {
  const s = baseStats();
  CLASSES[cls].apply(s);
  applyTree(s, taken);
  settle(s);
  const big = taken.flatMap((id) => NODES.get(id) ?? []).filter((n) => n.kind !== "small");
  const share = (v: number) => `${Math.round(v * 100)}%`;
  return (
    <>
      <small>{CLASSES[cls].name} сейчас</small>
      <dl className="web-total">
        <div><dt>Здоровье и щит</dt><dd>{s.maxHp} + {s.shield}</dd></div>
        <div><dt>Урон по тебе</dt><dd>{share((1 - s.armor) * s.taken)}</dd></div>
        <div><dt>Стрельба</dt><dd>{share(s.dmg * s.gun)}</dd></div>
        <div><dt>Ближний бой</dt><dd>{share(s.dmg * s.melee)}</dd></div>
        <div><dt>Заклинания</dt><dd>{share(s.spell)}</dd></div>
      </dl>
      {big.length > 0 && <p>{big.map((n) => n.name).join(", ")}</p>}
    </>
  );
}

function Root({ game, u }: { game: Game; u: UpgradeDef }) {
  const p = game.profile;
  const l = p.upgrades[u.id] ?? 0;
  const cost = u.cost(l);
  return (
    <div className="root">
      <Art id={u.art} />
      <span><b>{u.name}{u.max > 1 && <Lamps n={l} max={u.max} label="Уровень" />}</b><small>{u.desc}. {l > 0 || u.id === "reroll" || u.id === "spare" ? `Сейчас: ${u.value(l)}` : `Даст: ${u.value(1)}`}</small></span>
      {l < u.max
        ? <button className="primary" disabled={p.embers < cost} aria-label={`Вырастить: ${u.name}, ${cost}`} onClick={() => { game.audio.play("tree_buy"); game.updateProfile((q) => { q.embers -= cost; q.upgrades[u.id] = l + 1; }); }}><Ember />{cost}</button>
        : <em>Выращено</em>}
    </div>
  );
}

function Uproot({ game }: { game: Game }) {
  const [sure, setSure] = useState(false);
  const spent = spentOn(game.profile.upgrades);
  if (!spent) return null;
  return (
    <button className="secondary" onClick={() => {
      if (!sure) return setSure(true);
      setSure(false);
      game.audio.play("tree_refund");
      game.updateProfile((q) => { q.embers += spent; q.upgrades = {}; });
    }}>{sure ? `Точно? Вернётся ${spent}` : "Сбросить корни"}</button>
  );
}
