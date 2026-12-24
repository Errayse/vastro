import { useState } from "react";
import { BRANCHES, isOpen, NEED, spentOn, UPGRADE_BY_ID, UPGRADES, type Branch, type UpgradeDef } from "@/game/data/tree";
import type { Game } from "@/game/game";
import { Art, Lamps } from "./art";
import { Ember } from "./icons";

const FORK = { x: 50, y: 78 };
const TOPS: { b: Branch; x: number }[] = [{ b: "fire", x: 12 }, { b: "body", x: 31 }, { b: "class", x: 50 }, { b: "wind", x: 69 }, { b: "star", x: 88 }];

/** Painted picture of a node; the class ones follow the hero. */
const PICTURE: Partial<Record<string, string>> = {
  dmg: "g_heat", marks: "lens", loader: "drum", rage: "berserk", thrift: "oil",
  hp: "porcelain", regen: "ember", plates: "t_iron", spare: "wick", second: "shell",
  speed: "step", dash: "dash", high: "wing", dodge: "ghost", rope: "hook",
  spell: "shard", focus: "spring", wide: "blast", resonance: "nova", tide: "alchemy",
  purse: "sip", luck: "magnet", reroll: "swap", kit: "tram",
  gunner_a: "g_long", gunner_b: "g_chain", runner_a: "breath", runner_b: "r_reset",
  stoker_a: "pass_stoker", stoker_b: "t_quake", stargazer_a: "s_charge", stargazer_b: "s_nova",
};
const picture = (u: UpgradeDef) => PICTURE[u.id] ?? (u.cls && u.id.endsWith("_pow") ? u.cls : "echo");

function curve(a: { x: number; y: number }, b: { x: number; y: number }) {
  if (a.y === b.y) return `M${a.x} ${a.y}C${a.x} ${a.y + 10} ${b.x} ${b.y + 10} ${b.x} ${b.y}`;
  const m = (a.y + b.y) / 2;
  return `M${a.x} ${a.y}C${a.x} ${m} ${b.x} ${m} ${b.x} ${b.y}`;
}

export function Tree({ game }: { game: Game }) {
  const p = game.profile;
  const [sel, setSel] = useState("dmg");
  const [sure, setSure] = useState(false);
  const nodes = UPGRADES.filter((u) => !u.cls || u.cls === p.cls);
  const u = nodes.find((n) => n.id === sel) ?? nodes[0];
  const level = (n: UpgradeDef) => p.upgrades[n.id] ?? 0;
  const spent = spentOn(p.upgrades);

  const grow = () => {
    const cost = u.cost(level(u));
    if (level(u) >= u.max || !isOpen(u, p.upgrades) || p.embers < cost) {
      game.audio.play("denied");
      return;
    }
    game.audio.play("tree_buy", { rate: 1 + level(u) * 0.04 });
    game.updateProfile((q) => {
      q.embers -= cost;
      q.upgrades[u.id] = level(u) + 1;
    });
  };
  const reset = () => {
    if (!sure) {
      setSure(true);
      return;
    }
    setSure(false);
    game.audio.play("tree_refund");
    game.updateProfile((q) => {
      q.embers += spent;
      q.upgrades = {};
    });
  };

  const l = level(u);
  const full = l >= u.max;
  const open = isOpen(u, p.upgrades);
  const color = BRANCHES[u.branch].color;
  const parents = (u.from ?? []).map((id) => UPGRADE_BY_ID.get(id)?.name).filter(Boolean).map((n) => `«${n}»`);
  return (
    <div className="tree-wrap">
      <div className="tree">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path className="trunk" d={`M50 100L${FORK.x} ${FORK.y}`} />
          {nodes.flatMap((n) => (n.from ? n.from.map((id) => UPGRADE_BY_ID.get(id)).filter((q) => q !== undefined) : [FORK]).map((q, i) => (
            <path key={`${n.id}${i}`} d={curve(q, n)} className={level(n) > 0 ? "on" : isOpen(n, p.upgrades) ? "open" : ""} style={{ "--c": BRANCHES[n.branch].color } as React.CSSProperties} />
          )))}
        </svg>
        {TOPS.map((t) => <span key={t.b} className="branch" style={{ left: `${t.x}%`, color: BRANCHES[t.b].color }}>{BRANCHES[t.b].name}</span>)}
        {nodes.map((n) => {
          const k = level(n);
          const state = k >= n.max ? "full" : k > 0 ? "on" : isOpen(n, p.upgrades) ? "open" : "shut";
          return (
            <button
              key={n.id} className={`node node-${state}`} aria-pressed={u.id === n.id} aria-label={`${n.name}, уровень ${k} из ${n.max}`} title={n.name}
              style={{ left: `${n.x}%`, top: `${n.y}%`, "--c": BRANCHES[n.branch].color, "--p": k / n.max } as React.CSSProperties}
              onClick={() => { setSel(n.id); setSure(false); }} onDoubleClick={grow}
            >
              <Art id={picture(n)} /><em>{k}/{n.max}</em>
            </button>
          );
        })}
      </div>
      <div className="plate leaf" style={{ "--c": color } as React.CSSProperties}>
        <Art id={picture(u)} />
        <div>
          <b>{u.name}{u.max > 1 && <Lamps n={l} max={u.max} label="Уровень" />}</b>
          <span>{u.desc}</span>
          <p>
            {l > 0 || u.id === "reroll" || u.id === "spare" ? <strong>Сейчас: {u.value(l)}</strong> : <span>Ещё не выращено</span>}
            {!full && u.max > 1 && <span>Дальше: {u.value(l + 1)}</span>}
          </p>
          {!open && <small>Откроется после {parents.join(" или ")}, уровень {Math.min(NEED, ...(u.from ?? []).map((id) => UPGRADE_BY_ID.get(id)?.max ?? NEED))}</small>}
        </div>
        <button className="primary" disabled={full || !open || p.embers < u.cost(l)} onClick={grow}>{full ? "Выращено" : <>Вырастить <Ember />{u.cost(l)}</>}</button>
        {spent > 0 && <button className="secondary" onClick={reset}>{sure ? `Точно? Вернётся ${spent}` : "Сбросить дерево"}</button>}
      </div>
    </div>
  );
}
