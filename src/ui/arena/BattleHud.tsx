import { BOSS_INFO, BUILDABLE, BUILDINGS, CAMPS, CORE_INFO, HEROES, isBoss, RANK_KEYS, RANKS, SKILL_DEFS, SKILL_LEVELS, SPELL_DEFS, TEAMS, type RankKey, type Team } from "@/arena/data";
import { ITEMS, RUNE_INFO, SLOTS, TALENTS } from "@/arena/gear";
import type { ArenaUi, MatchUi } from "@/arena/store";
import { label, type Bind } from "@/game/data/binds";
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
  const key = (id: Bind) => label(game.profile.settings.keys, id);
  const low = m.hp / m.max < 0.3;
  const spells = [["v", key("skill"), SKILL_DEFS[me.cls]], ["q", key("spell1"), SPELL_DEFS[hero.q]], ["e", key("spell2"), SPELL_DEFS[hero.e]]] as const;
  return (
    <>
      <div className={`hud battle ${a.modal !== "none" || a.map ? "hud-dim" : ""}`}>
        <Score m={m} />
        <div className="hud-tl battle-purse">
          <div className="lvl" title="Уровень героя"><b><small>ур.</small>{m.level}</b><div className="meter"><i style={bar(m.next ? m.xp / m.next : 1)} /></div></div>
          <div className="sparks" title="Искры: твои улучшения"><Spark />{m.sparks}<small><kbd>{key("perks")}</kbd> {m.shop ? "купить" : "товары"}</small></div>
          <div className="brass" title="Латунь команды: постройки"><Icon name="gear" />{m.brass}<small>+{Math.round(m.income)} в минуту</small></div>
          {m.points > 0 && m.pick < 0 && <Ranks m={m} cls={me.cls} />}
        </div>
        <div className="battle-goal">
          <p>{m.goal}</p>
          <Soon m={m} />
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
            <div className={`battle-guard ${m.guarding ? "on" : ""}`} title="Силы на блок"><i style={bar(m.guard)} /></div>
            <Buffs m={m} />
            <div className="battle-cores">
              {m.infuse && <span style={tone(CORE_INFO[m.infuse.core].color)} title={CORE_INFO[m.infuse.core].weapon}>{CORE_INFO[m.infuse.core].name} в оружии ×{m.infuse.n}</span>}
              {m.cores.map((c, i) => <span key={i} className={i === m.coreAt ? "core on" : "core"} style={tone(CORE_INFO[c].color)}><i />{CORE_INFO[c].name}{i === m.coreAt && <kbd>{key("infuse")}</kbd>}</span>)}
            </div>
          </div>
        </div>
        <div className="hud-br">
          <div className="spells">
            {spells.map(([id, cap, d]) => {
              const shut = m.ranks[id] < 1;
              return (
                <div key={id} className={`spell ${id === "v" ? "skill" : ""} ${!shut && m.cd[id] <= 0 ? "ready" : ""}`} style={{ "--p": shut ? 1 : m.cd[id] / Math.max(m.cdMax[id], 0.01), "--a": 0, color: hex(CLASSES[me.cls].color) } as React.CSSProperties}>
                  <Art id={d.art} /><kbd>{cap}</kbd>{!shut && m.cd[id] > 0 && <span>{Math.ceil(m.cd[id])}</span>}{shut && <Icon name="lock" />}
                </div>
              );
            })}
          </div>
          <Bag m={m} use={key("reload")} />
          <div className="ammo battle-arms">
            <Gun id={m.armed && m.gun ? m.gun : m.blade} />
            <div>
              <span style={{ color: hex(m.infuse ? CORE_INFO[m.infuse.core].color : WEAPONS[m.blade].color) }}>{WEAPONS[m.armed && m.gun ? m.gun : m.blade].name}</span>
              {m.gun ? <small><kbd>{key("swap")}</kbd> {WEAPONS[m.armed ? m.blade : m.gun].name}{m.armed && <> <kbd>{key("trick")}</kbd> прицел</>}</small> : <small><kbd>{key("trick")}</kbd> блок</small>}
            </div>
            {m.armed && m.gun
              ? <><b className={m.ammo <= m.mag * 0.25 ? "low" : ""}>{m.reloading > 0 ? <i style={bar(m.reloading)} /> : m.ammo}</b><em>/{m.mag}</em></>
              : <div className="battle-series" title="Серия из трёх ударов">{m.charge > 0 ? <i className="wide" style={{ "--p": m.charge } as React.CSSProperties} /> : [0, 1, 2].map((i) => <i key={i} className={i <= m.step ? "on" : ""} />)}</div>}
          </div>
        </div>

        <div className="hud-bottom battle-bottom">
          {m.recall > 0 && <p className="hint">Возвращаемся на базу: {m.recall.toFixed(1).replace(".", ",")}. Не двигайся</p>}
          {m.stunned && <p className="hint">Ты оглушён</p>}
          {m.capture && <div className="battle-capture" style={tone(m.capture.mine ? "#8dffc4" : "#ff8ea2")}><b>{m.capture.text}</b><div><i style={bar(m.capture.k)} /></div></div>}
          {m.prompt.map((p) => <div key={p.key} className={p.bad ? "prompt bad" : "prompt"}><kbd>{key(p.key)}</kbd>{p.text}</div>)}
          {!m.build && m.pick < 0 && !m.capture && !m.prompt.length && m.time < 45 && <p className="hint">{m.time < 22 ? <><kbd>{key("fire")}</kbd> удар, держи для сильного. <kbd>{key("trick")}</kbd> блок: подними вовремя и отобьёшь</> : <><kbd>{key("perks")}</kbd> купи первые вещи, <kbd>{key("build")}</kbd> строить, <kbd>{key("map")}</kbd> карта</>}</p>}
        </div>
        {m.pick >= 0 && !m.build && !a.map && <Pick m={m} cls={me.cls} />}
        {m.build && <Build m={m} put={key("fire")} off={key("trick")} />}
        {m.respawn > 0 && a.modal !== "end" && (
          <div className="downed" role="status"><b>Ты погас</b><span>Вернёшься на базу через {Math.ceil(m.respawn)} с. <kbd>{key("perks")}</kbd> открыть лавку</span></div>
        )}
      </div>
      {a.map && a.modal === "none" && <MapSheet m={m} />}
      {a.banner && !a.map && a.modal === "none" && <div key={a.banner.id} className={`banner banner-${a.banner.tone}`}><h2>{a.banner.title}</h2><p>{a.banner.sub}</p></div>}
      {a.note && a.modal !== "end" && <p key={a.note.id} className="battle-note" role="status">{a.note.text}</p>}
      {!s.locked && a.modal === "none" && <button className="relock" onClick={() => game.input.lock()}>Нажми, чтобы продолжить</button>}
    </>
  );
}

const clock = (id: string, text: string, t: number) => <li key={id}><span>{text}</span><b>{formatTime(t)}</b></li>;
/** What is about to happen on the island. */
function Soon({ m }: { m: MatchUi }) {
  const bosses = m.camps.filter((c) => isBoss(c.kind));
  return (
    <ul className="battle-soon">
      {bosses.map((c) => (c.wait > 0 ? c.wait < 90 && clock(`${c.id}`, CAMPS[c.kind].name, c.wait) : <li key={c.id} className="now"><span>{CAMPS[c.kind].name}</span><b>на поле</b></li>))}
      {m.tram[0] >= 0 ? clock("tram", "Трамвай уйдёт через", m.tram[1]) : m.tram[1] < 60 && clock("tram", "Ночной трамвай", m.tram[1])}
    </ul>
  );
}

/** Short helps that run now, with what is left of them. */
function Buffs({ m }: { m: MatchUi }) {
  const enemy = m.team === 0 ? 1 : 0;
  const list: [string, string, number][] = [];
  if (m.rune) list.push([RUNE_INFO[m.rune.id].name, hex(RUNE_INFO[m.rune.id].color), m.rune.t]);
  if (m.wings > 0) list.push(["Крылья", "#ff9cec", m.wings]);
  if (m.dark[enemy] > 0) list.push(["Башни врага погасли", "#ffb03c", m.dark[enemy]]);
  if (m.dark[m.team] > 0) list.push(["Наши башни погасли", "#ff8a7a", m.dark[m.team]]);
  return <div className="battle-buffs">{list.map(([name, color, t]) => <span key={name} style={tone(color)}>{name} {Math.ceil(t)}</span>)}</div>;
}

function Bag({ m, use }: { m: MatchUi; use: string }) {
  return (
    <ul className="battle-bag" aria-label="Вещи">
      {Array.from({ length: SLOTS }, (_, i) => {
        const id = m.items[i];
        const works = id !== undefined && m.active?.id === id;
        return (
          <li key={i} className={works && m.active?.cd === 0 ? "ready" : ""} title={id && `${ITEMS[id].name}. ${ITEMS[id].desc}`}>
            {id && <Art id={ITEMS[id].art} />}
            {works && (m.active && m.active.cd > 0 ? <span>{Math.ceil(m.active.cd)}</span> : <kbd>{use}</kbd>)}
          </li>
        );
      })}
    </ul>
  );
}

/** One of two talents: the choice stays until the end of the match. */
function Pick({ m, cls }: { m: MatchUi; cls: keyof typeof HEROES }) {
  const pair = TALENTS[cls][m.pick];
  if (!pair) return null;
  return (
    <div className="battle-pick" role="status">
      <b>Талант {(m.pick + 1) * 5}-го уровня</b>
      <div>{pair.map((t, i) => <section key={t.name}><Art id={t.art} /><h3><kbd>{i + 1}</kbd>{t.name}</h3><p>{t.desc}</p></section>)}</div>
    </div>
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
  const names: Record<RankKey, string> = { q: SPELL_DEFS[HEROES[cls].q].name, e: SPELL_DEFS[HEROES[cls].e].name, v: SKILL_DEFS[cls].name, w: "Клинок +10%" };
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

function Build({ m, put, off }: { m: MatchUi; put: string; off: string }) {
  if (!m.build) return null;
  return (
    <div className="battle-build" role="status">
      <ul>
        {BUILDABLE.map((k, i) => (
          <li key={k} className={`${m.build?.kind === k ? "on" : ""} ${m.brass < BUILDINGS[k].cost[0] ? "dear" : ""}`}><kbd>{i + 1}</kbd><b>{BUILDINGS[k].name}</b><em>{BUILDINGS[k].cost[0]}</em><span>{BUILDINGS[k].desc}</span></li>
        ))}
      </ul>
      <p className={m.build.why ? "bad" : ""}>{m.build.why ?? `${put} поставить, ${off} отменить`}</p>
    </div>
  );
}

export function Table({ m, short = false }: { m: Pick<MatchUi, "seats" | "scores"> & { slot?: number }; short?: boolean }) {
  return (
    <div className="battle-tables">
      {([0, 1] as Team[]).map((t) => (
        <table key={t} style={tone(TEAMS[t].css)}>
          <thead><tr><th>{TEAMS[t].name}</th><th>Ур.</th>{short ? <th title="Победы, гибели, помощь">П / Г / А</th> : <><th>Победы</th><th>Гибели</th><th>Помощь</th><th>По зданиям</th></>}</tr></thead>
          <tbody>
            {m.seats.filter((q) => q.team === t).map((q) => {
              const r = m.scores.find((x) => x.slot === q.slot);
              return <tr key={q.slot} className={q.slot === m.slot ? "mine" : ""}><td><Face who={q.cls} />{q.name}</td><td>{r?.level ?? 1}</td>{short ? <td>{r?.kills ?? 0} / {r?.deaths ?? 0} / {r?.assists ?? 0}</td> : <><td>{r?.kills ?? 0}</td><td>{r?.deaths ?? 0}</td><td>{r?.assists ?? 0}</td><td>{Math.round(r?.siege ?? 0)}</td></>}</tr>;
            })}
          </tbody>
        </table>
      ))}
    </div>
  );
}

function MapSheet({ m }: { m: MatchUi }) {
  const bosses = m.camps.filter((c) => isBoss(c.kind));
  return (
    <div className="battle-map">
      <aside>
        <h2>Поле боя</h2>
        <section>
          <h3>Боссы</h3>
          <ul>{bosses.map((c) => isBoss(c.kind) && <li key={c.id}><b>{CAMPS[c.kind].name}<em className={c.wait > 0 ? "" : "now"}>{c.wait > 0 ? formatTime(c.wait) : "на поле"}</em></b><span>{BOSS_INFO[c.kind].prize}</span></li>)}</ul>
        </section>
        <section>
          <h3>Река</h3>
          <ul>
            <li><b>Ночной трамвай<em className={m.tram[0] < 0 ? "" : "now"}>{m.tram[0] < 0 ? formatTime(m.tram[1]) : `ещё ${formatTime(m.tram[1])}`}</em></b><span>Продаёт реликвии</span></li>
            <li><b>Дары у бродов<em className={m.runes ? "now" : ""}>{m.runes ? `лежит ${m.runes}` : "нет"}</em></b><span>Короткое сильное усиление тому, кто взял первым</span></li>
          </ul>
        </section>
        <section className="battle-legend">
          <h3>Знаки</h3>
          <ul><li><i className="lamp" />маяк</li><li><i className="tower" />башня</li><li><i className="hut" />барак</li><li><i className="camp" />нейтралы</li><li><i className="shop" />торговец</li></ul>
        </section>
        <Table m={m} short />
      </aside>
    </div>
  );
}
