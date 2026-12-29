import { useState } from "react";
import { CORE_INFO, STAT_COST, STAT_KEYS, STATS, TEAMS } from "@/arena/data";
import type { ArenaUi } from "@/arena/store";
import { formatTime } from "@/game/core/util";
import type { Game } from "@/game/game";
import { Lamps, tone } from "../art";
import { Icon, Spark } from "../icons";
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

function Shop({ game, a }: { game: Game; a: ArenaUi }) {
  const m = a.match;
  if (!m) return null;
  const close = () => game.arena.match?.closeModal();
  return (
    <div className="modal modal-shop" role="dialog" aria-label="Лавка">
      <header><h2>Лавка</h2><p>{m.shop ? "Улучшения остаются с тобой до конца матча" : "Покупать можно у главного маяка и у горна"}</p><span className="purse"><Spark />{m.sparks}</span></header>
      <div className="wares">
        {STAT_KEYS.map((k) => {
          const n = m.stats[k];
          const cost = STAT_COST[n];
          return (
            <button key={k} className="ware battle-ware" style={tone("#ffd28a")} disabled={!m.shop || cost === undefined || m.sparks < cost} onClick={() => game.arena.match?.buy(k)}>
              <Icon name={STATS[k].icon} /><b>{STATS[k].name}</b><span>{STATS[k].desc}</span><Lamps n={n} max={STAT_COST.length} label={STATS[k].name} />
              <em>{cost === undefined ? "Предел" : <><Spark />{cost}</>}</em>
            </button>
          );
        })}
      </div>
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
      <div className="plate battle-pause">{view === "rules" ? <Rules /> : <SettingsPanel game={game} />}</div>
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
