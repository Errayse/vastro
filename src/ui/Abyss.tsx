import { BOT_NAME, BOT_PARTS, COAL, partCost } from "@/game/data/abyss";
import { label, type Layout } from "@/game/data/binds";
import { holyOf, TIER, boonOf } from "@/game/data/boons";
import type { Game } from "@/game/game";
import type { AbyssUi } from "@/game/player/abyss";
import type { UiState } from "@/game/store";
import { Art, Lamps, tone } from "./art";
import { Part, Spark } from "./icons";
import { BuildRow } from "./Modals";

/** Everything that keeps the crew alive down there: the fire, the coal, the flares and the dark in the bones. */
export function AbyssHud({ a, keys }: { a: AbyssUi; keys: Layout }) {
  return (
      <div className={`lampion ${a.fuel < 0.25 ? "low" : ""}`}>
        <div className="lampion-head"><b>{a.belt}</b><span>Ярус {a.depth}. {a.trial}</span></div>
        <div className="fire" role="img" aria-label={`Огонь ${BOT_NAME}: ${a.left}`}><i style={{ transform: `scaleX(${a.fuel})` }} /><span>{a.left}</span></div>
        <ul>
          <li title="Уголь"><Art id="ember" />{a.coal}</li>
          <li title="Факелы"><Art id="wick" />{a.flares}<kbd>{label(keys, "flare")}</kbd></li>
          <li title="Латунь для Крохи"><Part />{a.brass}</li>
        </ul>
        {a.gap !== null && <p className={`chase ${a.gap < 14 ? "near" : ""}`} role="status">Тьма позади: {a.gap} м</p>}
        {a.hushed && <p className="dark-warn" role="status">{BOT_NAME} притих</p>}
        {a.dark > 0.05 && <p className="dark-warn" role="status">{a.lit ? "Тьма отпускает" : "Тьма жжёт. Вернись в свет"}</p>}
        {a.edge && <p className="on-edge" role="status">На грани: урон выше</p>}
      </div>
  );
}

/** A lullaby: whoever moves while it lasts is heard. */
export const Lull = ({ on }: { on: 1 | 2 }) => (
  <div className={`lull lull-${on}`} role="alert"><b>{on === 1 ? "Сейчас запоёт" : "Замри"}</b><span>{on === 1 ? "Когда услышишь, не двигайся" : "Она слышит шаги"}</span></div>
);

/** The workbench of the robot: fire and brass of the whole crew. */
export function BotSheet({ game }: { game: Game }) {
  const a = game.abyss.now;
  if (!a) return null;
  const coal = a.coal[game.seat] ?? 0;
  const tank = game.abyss.tank;
  const full = a.fuel >= tank - 1;
  return (
    <div className="modal modal-shop">
      <header><Art id="ember" className="face" /><div><h2>{BOT_NAME}</h2><p>Он тихо гудит и подставляет дверцу топки. Латунь на отряд общая.</p></div><span className="purse"><Part />{a.brass}</span></header>
      <div className="stoke">
        <div className="fire"><i style={{ transform: `scaleX(${Math.min(1, a.fuel / tank)})` }} /><span>{Math.ceil(a.fuel)} из {tank}</span></div>
        <button className="secondary" disabled={!coal || full} onClick={() => game.feed()}>{full ? "Бак полон" : coal ? `Накормить: ${coal} × ${COAL} огня` : "Угля нет"}</button>
      </div>
      <div className="wares">
        {BOT_PARTS.map((p, i) => {
          const l = a.bot[i] ?? 0;
          const top = l >= p.max;
          return (
            <button key={p.id} className="ware ware-bot" disabled={top || a.brass < partCost(l)} style={tone("#ffc46a")} onClick={() => game.tune(p.id)}>
              <Art id={p.art} />
              <b>{p.name}</b>
              <Lamps n={l} max={p.max} label="Уровень" />
              <span>{p.desc}. {l > 0 && `Сейчас ${p.value(l)}. `}{!top && `Станет ${p.value(l + 1)}`}</span>
              <em>{top ? "Лучше некуда" : <><Part />{partCost(l)}</>}</em>
            </button>
          );
        })}
      </div>
      <div className="actions"><button className="primary" onClick={() => game.resume()}><kbd>{label(game.profile.settings.keys, "use")}</kbd> В путь</button></div>
    </div>
  );
}

/** The font: a corrupted gift is washed off whole, or keeps its strength for sparks. */
export function FontSheet({ game, s }: { game: Game; s: UiState }) {
  const f = s.font;
  if (!f) return null;
  return (
    <div className="modal modal-shop">
      <header><Art id="well" className="face" /><div><h2>Купель</h2><p>{f.list.length ? "Смыть скверну можно даром, вместе с её силой. Освятить: сила остаётся, расплата уходит. Воды хватит на один дар. Свежая скверна воды не боится, сперва её надо выносить." : "Вода тихая и чистая. Скверны на тебе нет."}</p></div><span className="purse"><Spark />{f.sparks}</span></header>
      <ul className="foul">
        {f.list.map((b) => {
          const fresh = f.fresh[b.id] ?? 0;
          const why = fresh ? `Ещё ${fresh} врагов` : "";
          return (
          <li key={b.id} className="plate" style={tone(TIER.corrupt.color)}>
            <Art id={b.art ?? b.id} />
            <div><b>{b.name}</b><span>{b.desc}</span><em>{b.price}</em></div>
            <button className="secondary" disabled={fresh > 0 || f.washed} onClick={() => game.wash(b.id)}>{why || (f.washed ? "Купель пуста" : "Смыть")}</button>
            <button className="primary" disabled={fresh > 0 || f.spent || f.sparks < f.price} title={boonOf(holyOf(b.id))?.desc} onClick={() => game.sanctify(b.id)}>{f.spent ? "Купель устала" : <>Освятить <Spark />{f.price}</>}</button>
          </li>
          );
        })}
      </ul>
      <BuildRow s={s} />
      <div className="actions"><button className="primary" onClick={() => game.resume()}><kbd>{label(game.profile.settings.keys, "use")}</kbd> Отойти</button></div>
    </div>
  );
}
