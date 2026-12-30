import { useEffect, useState } from "react";
import { ARMS, BOSS_INFO, BOSSES, BUILDINGS, CAMPS, CORE_INFO, CORES, HEROES, isFormat, MAX_TEAM, QUICK, SEARCH_FILL, sizes, SKILL_DEFS, SPELL_DEFS, TEAMS, type Format, type Team } from "@/arena/data";
import { TALENT_LEVELS, TALENTS } from "@/arena/gear";
import type { Seat } from "@/arena/protocol";
import type { ArenaUi } from "@/arena/store";
import { label, type Bind, type Layout } from "@/game/data/binds";
import { CLASS_IDS, CLASSES } from "@/game/data/classes";
import { PLAYER_COLORS } from "@/game/data/meta";
import { WEAPONS } from "@/game/data/weapons";
import type { Game } from "@/game/game";
import type { UiState } from "@/game/store";
import { pc, siteOrigin } from "@/lib/platform";
import { Art, Face, Gun, hex, tone } from "../art";
import { spaced } from "../Crew";
import { Icon } from "../icons";
import { Panel } from "../Menu";
import { BattleHud } from "./BattleHud";
import { BattleModals } from "./BattleModals";

export const formatName = (f: Format) => f.replace("x", " на ");

/** Every screen of the lighthouse battle. */
export function Battle({ game, s, a }: { game: Game; s: UiState; a: ArenaUi }) {
  if (a.screen === "match") {
    return (
      <>
        <BattleHud game={game} s={s} a={a} />
        <BattleModals game={game} a={a} />
      </>
    );
  }
  return (
    <div className="menu menu-lobby menu-battle">
      <div className="menu-shade" />
      <div className="menu-col">
        {a.screen === "menu" && <Door game={game} s={s} a={a} />}
        {a.screen === "search" && <Search game={game} a={a} />}
        {a.screen === "room" && <Room game={game} s={s} a={a} />}
        {a.error && <p className="error" role="alert">{a.error}<button onClick={() => game.arena.store.set({ error: "" })}>Понятно</button></p>}
      </div>
    </div>
  );
}

type Tab = "find" | "bots" | "room" | "rules";

function Door({ game, s, a }: { game: Game; s: UiState; a: ArenaUi }) {
  const [tab, setTab] = useState<Tab>("find");
  const [format, setFormat] = useState<Format>(a.format);
  const busy = a.busy !== "";
  const arena = game.arena;
  return (
    <Panel title="Битва маяков" back={() => arena.closeMenu()} side={
      <div className="seg" role="tablist" aria-label="Как играть">
        {([["find", "Найти матч"], ["bots", "С ботами"], ["room", "Своя комната"], ["rules", "Правила"]] as const).map(([id, name]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{name}</button>)}
      </div>
    }>
      {tab !== "rules" && <p className="lead">Две команды, две базы. Захватывай маяки, строй башни и бараки и погаси главный маяк врага. Все начинают с нуля и врукопашную: прокачка из рейсов здесь не действует.</p>}
      {tab !== "rules" && <Picker game={game} />}
      {tab === "find" && (
        <>
          <h3>Сколько на сколько</h3>
          <div className="formats" role="radiogroup" aria-label="Размер команд">
            {QUICK.map((f) => <button key={f} role="radio" aria-checked={f === format} onClick={() => setFormat(f)}>{formatName(f)}</button>)}
          </div>
          <p className="muted">Если за {SEARCH_FILL} секунд придут не все, пустые места займут боты. Кто войдёт позже, сменит бота.</p>
          <button className="primary go" disabled={busy || !QUICK.includes(format)} onClick={() => void arena.search(format)}>{a.busy || "Искать матч"}</button>
        </>
      )}
      {tab === "bots" && (
        <>
          <h3>Сколько на сколько</h3>
          <Sizes value={format} onChange={setFormat} />
          <button className="primary go" disabled={busy} onClick={() => void arena.solo(format)}>{a.busy || "Начать"}</button>
        </>
      )}
      {tab === "room" && <Rooms game={game} s={s} a={a} format={format} onFormat={setFormat} />}
      {tab === "rules" && <Rules game={game} />}
    </Panel>
  );
}

/** Any number of players on each side, the first team is the player's own. */
function Sizes({ value, onChange }: { value: Format; onChange?: (f: Format) => void }) {
  const now = sizes(value);
  return (
    <div className="sizes">
      {([0, 1] as const).map((t) => (
        <div key={t} style={tone(TEAMS[t].css)}>
          <b>{TEAMS[t].name}</b>
          <div className="formats" role="radiogroup" aria-label={`Игроков в команде ${TEAMS[t].name}`}>
            {Array.from({ length: MAX_TEAM }, (_, i) => i + 1).map((n) => (
              <button key={n} role="radio" aria-checked={now[t] === n} disabled={!onChange} onClick={() => {
                const f = t === 0 ? `${n}x${now[1]}` : `${now[0]}x${n}`;
                if (isFormat(f)) onChange?.(f);
              }}>{n}</button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** The four heroes with what they carry in this mode. */
function Picker({ game }: { game: Game }) {
  const id = game.profile.cls;
  const h = HEROES[id];
  return (
    <div className="battle-heroes">
      <div className="battle-faces" role="radiogroup" aria-label="Герой">
        {CLASS_IDS.map((c) => (
          <button key={c} role="radio" aria-checked={c === id} style={tone(CLASSES[c].color)} onClick={() => game.updateProfile((p) => { p.cls = c; })}>
            <Face who={c} /><span>{CLASSES[c].name}</span>
          </button>
        ))}
      </div>
      <div className="plate battle-kit" style={tone(CLASSES[id].color)}>
        <div className="battle-guns"><figure><Gun id={h.arm} /><figcaption>{WEAPONS[h.arm].name}</figcaption></figure><p>{ARMS[h.arm].desc}. {ARMS[h.arm].third}. {ARMS[h.arm].strong}.</p></div>
        <ul>
          {([["spell1", SPELL_DEFS[h.q]], ["spell2", SPELL_DEFS[h.e]], ["skill", SKILL_DEFS[id]]] as const).map(([key, d]) => <li key={key}><Art id={d.art} /><div><b>{d.name}<kbd>{label(game.profile.settings.keys, key)}</kbd></b><span>{d.desc}</span></div></li>)}
        </ul>
        <p className="muted">{h.passive}</p>
        <details className="battle-talents"><summary>Таланты по уровням</summary><ul>{TALENTS[id].map((pair, i) => <li key={i}><b>{TALENT_LEVELS[i]}</b>{pair.map((t) => <span key={t.name}><strong>{t.name}</strong> {t.desc}</span>)}</li>)}</ul></details>
      </div>
    </div>
  );
}

function Rooms({ game, s, a, format, onFormat }: { game: Game; s: UiState; a: ArenaUi; format: Format; onFormat: (f: Format) => void }) {
  const [code, setCode] = useState("");
  const [open, setOpen] = useState(false);
  const [site, setSite] = useState(!pc);
  useEffect(() => {
    if (!pc) return;
    void game.refreshRooms();
    const t = setInterval(() => void game.refreshRooms(), 5000);
    return () => clearInterval(t);
  }, [game]);
  const busy = a.busy !== "";
  const near = s.nearby?.filter((r) => r.arena) ?? [];
  return (
    <>
      <div className="crew-doors">
        <section className="plate door">
          <h3>Создать</h3>
          <Sizes value={format} onChange={onFormat} />
          {pc && (
            <div className="seg" role="radiogroup" aria-label="Где открыть комнату">
              <button role="radio" aria-checked={!site} onClick={() => setSite(false)}>Без сервера</button>
              <button role="radio" aria-checked={site} onClick={() => setSite(true)}>Через сайт</button>
            </div>
          )}
          <label className="check"><input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} /> Пускать игроков из поиска</label>
          <button className="primary" disabled={busy} onClick={() => void game.arena.create(format, open ? "public" : "code", site ? "site" : "pc")}>{a.busy || "Создать комнату"}</button>
        </section>
        <form className="plate door" onSubmit={(e) => { e.preventDefault(); if (code.trim()) void game.arena.join(code); }}>
          <h3>Войти к другу</h3>
          <p className="muted">Код хост видит в своей комнате.</p>
          <input id="battle-code" aria-label="Код комнаты" placeholder="Код комнаты" value={code} maxLength={32} autoComplete="off" spellCheck={false} onChange={(e) => setCode(e.target.value.toUpperCase())} />
          <button className="secondary" disabled={busy || !code.trim()}>Войти</button>
        </form>
      </div>
      {near.length > 0 && (
        <section className="rooms">
          <h3>В твоей сети</h3>
          <ul>{near.map((r) => <li key={r.code}><button disabled={busy} onClick={() => void game.arena.join(r.code)}><b>{r.name}</b><span>{r.arena && isFormat(r.arena) ? formatName(r.arena) : ""}{r.inRun ? ", бой идёт" : ""}</span><em>{r.players}</em></button></li>)}</ul>
        </section>
      )}
    </>
  );
}

function Search({ game, a }: { game: Game; a: ArenaUi }) {
  const r = a.room;
  return (
    <Panel title={`Поиск: ${formatName(a.format)}`} back={() => game.arena.toMenu()}>
      <p className="lead" role="status">{!r ? a.busy || "Ищем открытые битвы" : r.start >= 0 ? `Начнём через ${Math.ceil(r.start)} с или раньше, если соберутся все` : "Ждём хоста"}</p>
      {a.link === "stalled" && <p className="link-lost" role="status">Связь прервалась. Переподключаемся</p>}
      {r && <Teams game={game} a={a} seats={r.seats} />}
      <Picker game={game} />
      <div className="actions"><button className="secondary" onClick={() => game.arena.toMenu()}>Отменить поиск</button></div>
    </Panel>
  );
}

function Room({ game, a }: { game: Game; s: UiState; a: ArenaUi }) {
  const r = a.room;
  const arena = game.arena;
  if (!r) return <Panel title="Комната" back={() => arena.toMenu()}><p className="lead">Входим в комнату</p></Panel>;
  const both = r.bots || ([0, 1] as const).every((t) => r.seats.some((q) => q.team === t && q.who === "human"));
  const [n, m] = sizes(r.format);
  return (
    <Panel title={`Комната ${formatName(r.format)}`} back={() => arena.toMenu()}>
      {a.code && (
        <div className="invites">
          <div className="invite"><span className="muted">Код комнаты</span> <b>{spaced(a.code)}</b></div>
          <Copy text={spaced(a.code)} name="Скопировать код" />
          {a.code.length <= 5 && <Copy text={`${siteOrigin()}/?battle=${a.code}`} name="Скопировать ссылку" />}
        </div>
      )}
      {a.link === "stalled" && <p className="link-lost" role="status">Связь прервалась. Переподключаемся</p>}
      <Teams game={game} a={a} seats={r.seats} />
      <div className="actions">{([0, 1] as const).map((t) => <button key={t} className="secondary" disabled={r.seats[a.slot]?.team === t || !r.seats.some((q) => q.team === t && q.who === "open")} onClick={() => arena.setSide(t)}>За «{TEAMS[t].name}»</button>)}</div>
      {a.isHost && (
        <>
          <h3>Сколько на сколько</h3>
          <Sizes value={r.format} onChange={(format) => arena.setRoom({ format })} />
          <label className="check"><input type="checkbox" checked={r.bots} onChange={(e) => arena.setRoom({ bots: e.target.checked })} /> Боты на пустые места</label>
          {n !== m && <label className="check"><input type="checkbox" checked={r.even} onChange={(e) => arena.setRoom({ even: e.target.checked })} /> Усилить меньшую команду, чтобы силы были равны</label>}
        </>
      )}
      <Picker game={game} />
      <div className="actions">
        {a.isHost ? <button className="primary go" disabled={!both} onClick={() => arena.start()}>Начать битву</button> : <p className="lead">Ждём, пока хост начнёт</p>}
        {a.isHost && !both && <p className="muted">Без ботов нужен хотя бы один игрок в каждой команде.</p>}
      </div>
    </Panel>
  );
}

function Copy({ text, name }: { text: string; name: string }) {
  const [done, setDone] = useState(false);
  return <button className="secondary" onClick={() => void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }, () => {})}><Icon name="copy" />{done ? "Готово" : name}</button>;
}

function Teams({ game, a, seats }: { game: Game; a: ArenaUi; seats: Seat[] }) {
  return (
    <div className="battle-teams">
      {([0, 1] as Team[]).map((t) => (
        <section key={t} style={tone(TEAMS[t].css)} aria-label={TEAMS[t].name}>
          <h3>{TEAMS[t].name}</h3>
          <ul>
            {seats.filter((q) => q.team === t).map((q) => (
              <li key={q.slot} className={q.slot === a.slot ? "mine" : q.who === "open" ? "free" : ""}>
                {q.who === "open" ? <><i /><span>{a.room?.bots ? "Место для игрока или бота" : "Свободное место"}</span></> : (
                  <><Face who={q.cls} /><span><b style={{ color: hex(PLAYER_COLORS[q.color] ?? PLAYER_COLORS[0]) }}>{q.name}</b><small>{CLASSES[q.cls].name}</small></span></>
                )}
                {a.isHost && q.who === "human" && q.slot !== a.slot && <button className="kick" onClick={() => game.arena.kick(q.slot)}>Убрать</button>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** What the keys do here, by the player's own layout. */
function keysOf(l: Layout): [string, string][] {
  const k = (...ids: Bind[]) => ids.map((id) => label(l, id)).join("  ");
  return [
    [k("fire"), "удар; три подряд дают серию"], [`${k("fire")} держать`, "сильный удар"], [k("trick"), "блок; поднятый вовремя отбивает и оглушает"], [k("spell1", "spell2", "skill"), "умения"],
    ["1 2 3 4", `усилить ${[k("spell1"), k("spell2"), k("skill")].join(", ")} или клинок; выбрать талант`],
    [k("perks"), "товары торговцев"], [k("reload"), "применить вещь: фляга, рог, карманное время"], [`${k("swap")}, колесо`, "клинок или купленный ствол"], [`${k("trick")} со стволом`, "прицелиться"], [k("build"), `строить: 1 башня, 2 барак, 3 горн, ${k("fire")} поставить`],
    [k("use"), "улучшить постройку, говорить с торговцем"], [k("flare"), "вставить сердечник в постройку"], [k("infuse"), "вставить сердечник в клинок"], [k("other"), "выбрать другой сердечник"],
    [k("recall"), "вернуться на базу"], [k("map"), "карта"], [k("ping"), "метка для своих"], [k("dash", "slide"), "рывок и подкат"],
  ];
}

/** Everything a newcomer needs to know; also shown on the pause screen. */
export function Rules({ game }: { game: Game }) {
  return (
    <div className="scroll battle-rules">
      <h3>Как победить</h3>
      <p>Погаси главный маяк врага. Он уязвим, только пока твоя команда держит хотя бы один соседний с ним маяк. После 17-й минуты оба главных маяка догорают сами, быстрее у того, у кого меньше земли.</p>
      <h3>Ближний бой</h3>
      <p>Огнестрела на старте нет ни у кого. Каждый третий удар серии сильнее, а сильный удар ломает блок и дистанцию. Блок держит удары и снаряды спереди, но тратит силы, и от умений и ударов боссов не спасает. Поднял блок в последний миг: удар отбит, враг оглушён, твой ответ вдвое сильнее.</p>
      <h3>Земля</h3>
      <p>Встань в круг маяка и подожди. Забрать можно только маяк рядом со своей землёй, и сначала надо разрушить там постройки врага. Каждый маяк даёт латунь и место для пяти построек.</p>
      <h3>Постройки за латунь команды</h3>
      <ul>{(["tower", "barracks", "forge"] as const).map((k) => <li key={k}><b>{BUILDINGS[k].name}, {BUILDINGS[k].cost[0]}</b> {BUILDINGS[k].desc}. {BUILDINGS[k].up}.</li>)}</ul>
      <h3>Нейтралы</h3>
      <ul>
        <li><b>{CAMPS.pack.name} и {CAMPS.shell.name.toLowerCase()}</b> Дают латунь команде.</li>
        {(["wicks", "cluster", "cogs"] as const).map((k) => {
          const core = CAMPS[k].core;
          return core && <li key={k}><b>{CAMPS[k].name}</b> Роняют сердечник «{CORE_INFO[core].name}».</li>;
        })}
      </ul>
      <h3>Боссы</h3>
      <ul>{BOSSES.map((b) => <li key={b}><b>{CAMPS[b].name}</b> {BOSS_INFO[b].sub}. Награда: {BOSS_INFO[b].prize.toLowerCase()}.</li>)}</ul>
      <p>Звонарь и королева просыпаются на пятой минуте в логовах у реки, Затмение приходит в центр на двенадцатой. Их удары заранее видны кругами на земле.</p>
      <h3>Торговцы</h3>
      <p>Лавка стоит на базе и открыта у горнов. В лесах прячутся торговцы с редкостями, с 8-й минуты они продают стволы. Ночной трамвай приходит к реке каждые четыре минуты и привозит реликвии. Две простые вещи складываются в одну сильную.</p>
      <h3>Уровни и дары</h3>
      <p>Уровней 25. На 5, 10, 15 и 20-м выбираешь один из двух талантов, и они меняют умения. У бродов каждые сто секунд появляются дары реки: ярость, ветер, стекло или ясность.</p>
      <h3>Сердечники</h3>
      <ul>{CORES.map((c) => <li key={c} style={tone(CORE_INFO[c].color)}><b>{CORE_INFO[c].name}</b> В клинке: {CORE_INFO[c].weapon.toLowerCase()}. В башне: {CORE_INFO[c].tower.toLowerCase()}. В бараке: {CORE_INFO[c].barracks.toLowerCase()}.</li>)}</ul>
      <h3>Искры</h3>
      <p>Твои личные. Их дают время, бойцы, нейтралы и победы над героями. Трать их у торговцев.</p>
      <h3>Клавиши</h3>
      <dl className="battle-keys">{keysOf(game.profile.settings.keys).map(([k, t]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{t}</dd></div>)}</dl>
    </div>
  );
}
