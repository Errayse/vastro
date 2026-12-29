import { useState } from "react";
import { CORE_INFO, GUN_TIME, TEAMS } from "@/arena/data";
import { buyProblem, deal, ITEM_IDS, ITEMS, RESALE, SELLERS, SLOTS, worth, type ItemId, type Seller } from "@/arena/gear";
import type { ArenaUi } from "@/arena/store";
import { formatTime } from "@/game/core/util";
import type { Game } from "@/game/game";
import { Art, Gun, tone } from "../art";
import { Spark } from "../icons";
import { SettingsPanel } from "../Settings";
import { Rules } from "./Battle";
import { Table } from "./BattleHud";

export function BattleModals({ game, a }: { game: Game; a: ArenaUi }) {
  switch (a.modal) {
    case "none":
      return null;
    case "shop":
      return <Shop game={game} a={a} />;
    case "pause":
      return <Pause game={game} a={a} />;
    case "end":
      return <Finish game={game} a={a} />;
  }
}

const GROUPS: Record<Seller, readonly [string, (id: ItemId) => boolean][]> = {
  1: [["Простые вещи", (id) => !ITEMS[id].from], ["Сильные: собираются из двух простых", (id) => !!ITEMS[id].from]],
  2: [["Редкости", (id) => !ITEMS[id].gun], [`Стволы: с ${GUN_TIME / 60}-й минуты, один на руки`, (id) => !!ITEMS[id].gun]],
  3: [["Реликвии", () => true]],
};

function Shop({ game, a }: { game: Game; a: ArenaUi }) {
  const m = a.match;
  const [tab, setTab] = useState<Seller>(m?.shop || 1);
  if (!m) return null;
  const close = () => game.arena.match?.closeModal();
  return (
    <div className="modal modal-shop battle-shop" role="dialog" aria-label="Торговцы">
      <header>
        <h2>{SELLERS[tab].name}</h2>
        <div className="seg" role="tablist" aria-label="Торговцы">{([1, 2, 3] as const).map((n) => <button key={n} role="tab" aria-selected={tab === n} onClick={() => setTab(n)}>{SELLERS[n].name}{m.shop === n && " (рядом)"}</button>)}</div>
        <span className="purse"><Spark />{m.sparks}</span>
      </header>
      <p className={m.shop === tab ? "muted" : "battle-far"}>{m.shop === tab ? "Вещи остаются с тобой до конца матча, их шесть" : `Здесь можно только посмотреть. ${SELLERS[tab].where}`}</p>
      {GROUPS[tab].map(([title, fits]) => (
        <section key={title}>
          <h3>{title}</h3>
          <div className="battle-goods">
            {ITEM_IDS.filter((id) => ITEMS[id].seller === tab && fits(id)).map((id) => {
              const d = ITEMS[id];
              const why = buyProblem(id, m.items, m.sparks, m.shop, m.time);
              return (
                <button key={id} disabled={why !== null} title={why ?? ""} onClick={() => game.arena.match?.buy(id)}>
                  {d.gun ? <Gun id={d.gun} /> : <Art id={d.art} />}
                  <b>{d.name}</b><em><Spark />{deal(id, m.items).cost}</em>
                  <span>{d.desc}</span>
                  {d.from && <small>{d.from.map((q) => <i key={q} className={m.items.includes(q) ? "own" : ""}>{ITEMS[q].name}</i>)}</small>}
                  {why && m.shop === tab && <u>{why}</u>}
                </button>
              );
            })}
          </div>
        </section>
      ))}
      <section className="battle-own">
        <h3>Твоя сумка</h3>
        <ul>
          {Array.from({ length: SLOTS }, (_, i) => {
            const id = m.items[i];
            return <li key={i}>{id ? <><Art id={ITEMS[id].art} /><b>{ITEMS[id].name}</b><button className="secondary" disabled={!m.shop} onClick={() => game.arena.match?.sell(i)}>Продать за {Math.round(worth(id) * RESALE)}</button></> : <span className="muted">Пусто</span>}</li>;
          })}
        </ul>
      </section>
      {m.cores.length > 0 && (
        <section className="battle-infuse">
          <h3>Сердечники в оружие</h3>
          <div className="actions">{m.cores.map((c, i) => <button key={i} className="secondary" style={tone(CORE_INFO[c].color)} onClick={() => game.arena.match?.infuse(c)}>{CORE_INFO[c].name}: {CORE_INFO[c].weapon.toLowerCase()}</button>)}</div>
          <p className="muted">Одинаковые складываются до трёх, другой заменит прежний.</p>
        </section>
      )}
      <button className="primary" onClick={close}>Вернуться в бой</button>
    </div>
  );
}

function Pause({ game, a }: { game: Game; a: ArenaUi }) {
  const [view, setView] = useState<"settings" | "rules">("rules");
  const arena = game.arena;
  return (
    <div className="modal modal-pause" role="dialog" aria-label="Пауза">
      <nav className="pause-nav">
        <h2>{arena.paused ? "Пауза" : "Бой идёт"}</h2>
        <button className="primary" onClick={() => arena.match?.closeModal()}>Продолжить</button>
        <button className="secondary" onClick={() => setView("rules")}>Правила и клавиши</button>
        <button className="secondary" onClick={() => setView("settings")}>Настройки</button>
        <button className="secondary" onClick={() => arena.toMenu()}>Покинуть бой</button>
        {a.isHost && !arena.paused && <p className="muted">Матч идёт на твоём компьютере. Если выйдешь, он закончится для всех.</p>}
      </nav>
      <div className="plate battle-pause">{view === "rules" ? <Rules game={game} /> : <SettingsPanel game={game} />}</div>
    </div>
  );
}

function Finish({ game, a }: { game: Game; a: ArenaUi }) {
  const e = a.end;
  if (!e) return null;
  const arena = game.arena;
  const own = a.code !== "" && !arena.found;
  return (
    <div className={`end ${e.won ? "end-win" : "end-lose"} battle-end`}>
      <section>
        <h1>{e.won ? "Победа" : "Поражение"}</h1>
        <p className="lead">{TEAMS[e.team].name} держит острова. Матч длился {formatTime(e.time)}.</p>
        <Table m={{ seats: e.seats, scores: e.scores, slot: a.slot }} />
        <div className="actions">
          {own ? <button className="primary go" onClick={() => arena.toRoom()}>В комнату</button> : <button className="primary go" onClick={() => arena.again()}>{arena.found ? "Искать ещё" : "Ещё раз"}</button>}
          <button className="secondary" onClick={() => arena.toMenu()}>В меню</button>
        </div>
      </section>
    </div>
  );
}
