import { BUILDABLE, BUILDINGS, CORE_INFO, HEROES, RANK_KEYS, RANKS, SKILL_DEFS, SKILL_LEVELS, SPELL_DEFS, TEAMS, type RankKey, type Team } from "@/arena/data";
import type { ArenaUi, MatchUi } from "@/arena/store";
import { formatTime } from "@/game/core/util";
import { CLASSES } from "@/game/data/classes";
import { WEAPONS } from "@/game/data/weapons";
import type { Game } from "@/game/game";
import type { UiState } from "@/game/store";
import { Art, Face, Gun, hex, tone } from "../art";
import { Icon, Spark } from "../icons";

const bar = (v: number) => ({ transform: `scaleX(${Math.max(0, Math.min(1, v))})` });

export function BattleHud({ game, s, a }: { game: Game; s: UiState; a: ArenaUi }) {
  const m = a.match;
  if (!m) return <div className="hud"><p className="battle-wait">Готовим поле</p></div>;
  const me = m.seats.find((q) => q.slot === m.slot);
  if (!me) return null;
  const hero = HEROES[me.cls];
  const low = m.hp / m.max < 0.3;
  const spells = [["v", "V", SKILL_DEFS[me.cls]], ["q", "Q", SPELL_DEFS[hero.q]], ["e", "E", SPELL_DEFS[hero.e]]] as const;
  return (
    <>
      <div className={`hud battle ${a.modal !== "none" || a.map ? "hud-dim" : ""}`}>
        <Score m={m} />
        <div className="hud-tl battle-purse">
          <div className="lvl" title="Уровень героя"><b>{m.level}</b><div className="meter"><i style={bar(m.next ? m.xp / m.next : 1)} /></div></div>
          <div className="sparks" title="Искры: твои улучшения"><Spark />{m.sparks}{m.shop && !m.respawn && <small><kbd>Tab</kbd> лавка</small>}</div>
          <div className="brass" title="Латунь команды: постройки"><Icon name="gear" />{m.brass}<small>+{Math.round(m.income)} в минуту</small></div>
          {m.points > 0 && <Ranks m={m} cls={me.cls} />}
        </div>
        <div className="battle-goal">
          <p>{m.goal}</p>
          <ul className="battle-feed" aria-live="polite">{a.feed.map((f) => <li key={f.id} style={f.team === null ? undefined : tone(TEAMS[f.team].css)}>{f.text}</li>)}</ul>
        </div>
        {a.link === "stalled" && <p className="link-lost battle-link" role="status">Связь прервалась. Переподключаемся</p>}

        <div className="hud-bl">
          <Face who={me.cls} className={low ? "low" : ""} />
          <div className="vital">
            <div className="dashes"><i style={{ "--p": m.dash } as React.CSSProperties} /></div>
            <div className="hp">
              <b>{Math.ceil(m.hp)}</b>
              <div className={low ? "bar low" : "bar"}><i style={bar(m.hp / m.max)} />{m.shield > 0 && <u style={bar(m.shield / m.max)} />}</div>
            </div>
            <div className="battle-cores">
              {m.infuse && <span style={tone(CORE_INFO[m.infuse.core].color)} title={CORE_INFO[m.infuse.core].weapon}>{CORE_INFO[m.infuse.core].name} в оружии ×{m.infuse.n}</span>}
              {m.cores.map((c, i) => <span key={i} className={i === m.coreAt ? "core on" : "core"} style={tone(CORE_INFO[c].color)}><i />{CORE_INFO[c].name}{i === m.coreAt && <kbd>H</kbd>}</span>)}
            </div>
          </div>
        </div>
        <div className="hud-br">
          <div className="spells">
            {spells.map(([key, cap, d]) => {
              const shut = m.ranks[key] < 1;
              return (
                <div key={key} className={`spell ${key === "v" ? "skill" : ""} ${!shut && m.cd[key] <= 0 ? "ready" : ""}`} style={{ "--p": shut ? 1 : m.cd[key] / Math.max(m.cdMax[key], 0.01), "--a": 0, color: hex(CLASSES[me.cls].color) } as React.CSSProperties}>
                  <Art id={d.art} /><kbd>{cap}</kbd>{!shut && m.cd[key] > 0 && <span>{Math.ceil(m.cd[key])}</span>}{shut && <Icon name="lock" />}
                </div>
              );
            })}
          </div>
          <div className="ammo">
            <Gun id={m.arm} />
            <div><span style={{ color: hex(m.infuse ? CORE_INFO[m.infuse.core].color : WEAPONS[m.arm].color) }}>{WEAPONS[m.arm].name}</span><small><kbd>X</kbd> {WEAPONS[m.other].name}</small></div>
            <b className={m.ammo <= m.mag * 0.25 ? "low" : ""}>{m.reloading > 0 ? <i style={bar(m.reloading)} /> : m.ammo}</b><em>/{m.mag}</em>
          </div>
        </div>

        <div className="hud-bottom battle-bottom">
          {m.recall > 0 && <p className="hint">Возвращаемся на базу: {m.recall.toFixed(1).replace(".", ",")}. Не двигайся</p>}
          {m.stunned && <p className="hint">Ты оглушён</p>}
          {m.capture && <div className="battle-capture" style={tone(m.capture.mine ? "#8dffc4" : "#ff8ea2")}><b>{m.capture.text}</b><div><i style={bar(m.capture.k)} /></div></div>}
          {m.prompt.map((p) => <div key={p.key} className={p.bad ? "prompt bad" : "prompt"}><kbd>{p.key}</kbd>{p.text}</div>)}
          {!m.build && !m.capture && !m.prompt.length && m.time < 40 && <p className="hint"><kbd>B</kbd> строить, <kbd>M</kbd> карта, <kbd>ПКМ</kbd> метка</p>}
        </div>
        {m.build && <Build m={m} />}
        {m.respawn > 0 && a.modal !== "end" && (
          <div className="downed" role="status"><b>Ты погас</b><span>Вернёшься на базу через {Math.ceil(m.respawn)} с. <kbd>Tab</kbd> открыть лавку</span></div>
        )}
      </div>
      {a.map && a.modal === "none" && <MapSheet m={m} />}
      {a.banner && a.modal === "none" && <div key={a.banner.id} className={`banner banner-${a.banner.tone}`}><h2>{a.banner.title}</h2><p>{a.banner.sub}</p></div>}
      {a.note && a.modal !== "end" && <p key={a.note.id} className="battle-note" role="status">{a.note.text}</p>}
      {!s.locked && a.modal === "none" && <button className="relock" onClick={() => game.input.lock()}>Нажми, чтобы продолжить</button>}
    </>
  );
}

/** Both teams along the top: who is alive, how much land and how whole the lighthouse is. */
function Score({ m }: { m: MatchUi }) {
  const side = (t: Team) => {
    const kills = m.scores.filter((q) => m.seats.find((x) => x.slot === q.slot)?.team === t).reduce((n, q) => n + q.kills, 0);
    return (
      <div className={`battle-side side-${t}`} style={tone(TEAMS[t].css)}>
        <ul>
          {m.seats.filter((q) => q.team === t).map((q) => (
            <li key={q.slot} className={m.down.includes(q.slot) ? "down" : ""} title={q.name}><Face who={q.cls} /><b>{m.scores.find((x) => x.slot === q.slot)?.level ?? 1}</b></li>
          ))}
        </ul>
        <div className="battle-home" title="Главный маяк"><i style={bar(m.homes[t])} /><span>{m.besieged[t] ? "Под ударом" : `Маяков: ${m.land[t]}`}</span></div>
        <strong>{kills}</strong>
      </div>
    );
  };
  return <div className="battle-score">{side(0)}<time>{formatTime(m.time)}</time>{side(1)}</div>;
}

function Ranks({ m, cls }: { m: MatchUi; cls: keyof typeof HEROES }) {
  const names: Record<RankKey, string> = { q: SPELL_DEFS[HEROES[cls].q].name, e: SPELL_DEFS[HEROES[cls].e].name, v: SKILL_DEFS[cls].name, w: "Оружие +14%" };
  return (
    <div className="battle-ranks">
      <b>Очки умений: {m.points}</b>
      {RANK_KEYS.map((k, i) => {
        const shut = m.ranks[k] >= RANKS[k] || (k === "v" && m.level < (SKILL_LEVELS[m.ranks.v] ?? 99));
        return <span key={k} className={shut ? "shut" : ""}><kbd>{i + 1}</kbd>{names[k]}<u>{Array.from({ length: RANKS[k] }, (_, n) => <i key={n} className={n < m.ranks[k] ? "on" : ""} />)}</u></span>;
      })}
    </div>
  );
}

function Build({ m }: { m: MatchUi }) {
  if (!m.build) return null;
  return (
    <div className="battle-build" role="status">
      <ul>
        {BUILDABLE.map((k, i) => (
          <li key={k} className={`${m.build?.kind === k ? "on" : ""} ${m.brass < BUILDINGS[k].cost[0] ? "dear" : ""}`}><kbd>{i + 1}</kbd><b>{BUILDINGS[k].name}</b><em>{BUILDINGS[k].cost[0]}</em><span>{BUILDINGS[k].desc}</span></li>
        ))}
      </ul>
      <p className={m.build.why ? "bad" : ""}>{m.build.why ?? "ЛКМ поставить, ПКМ отменить"}</p>
    </div>
  );
}

export function Table({ m }: { m: Pick<MatchUi, "seats" | "scores"> & { slot?: number } }) {
  return (
    <div className="battle-tables">
      {([0, 1] as Team[]).map((t) => (
        <table key={t} style={tone(TEAMS[t].css)}>
          <thead><tr><th>{TEAMS[t].name}</th><th>Ур.</th><th>Победы</th><th>Гибели</th><th>Помощь</th><th>По зданиям</th></tr></thead>
          <tbody>
            {m.seats.filter((q) => q.team === t).map((q) => {
              const r = m.scores.find((x) => x.slot === q.slot);
              return <tr key={q.slot} className={q.slot === m.slot ? "mine" : ""}><td><Face who={q.cls} />{q.name}</td><td>{r?.level ?? 1}</td><td>{r?.kills ?? 0}</td><td>{r?.deaths ?? 0}</td><td>{r?.assists ?? 0}</td><td>{Math.round(r?.siege ?? 0)}</td></tr>;
            })}
          </tbody>
        </table>
      ))}
    </div>
  );
}

function MapSheet({ m }: { m: MatchUi }) {
  return <div className="battle-map"><h2>Поле боя</h2><p>Круги это маяки, треугольники башни, прямоугольники бараки, ромбы нейтралы. Чужую землю бери по соседству со своей.</p><Table m={m} /></div>;
}
