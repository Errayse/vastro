import { useEffect, useState } from "react";
import { CLASSES } from "@/game/data/classes";
import { BELTS } from "@/game/data/belts";
import { DAWNS, LETTERS, TENTH } from "@/game/data/story";
import { TALKS } from "@/game/data/talks";
import { chapter, SPEAKERS } from "@/game/story";
import { DIFFICULTIES, freePoints, levelFromXp, PLAYER_COLORS, xpForLevel } from "@/game/data/meta";
import type { Game } from "@/game/game";
import type { UiState } from "@/game/store";
import { pc } from "@/lib/platform";
import { Face, tone } from "./art";
import { Crew } from "./Crew";
import { Difficulty } from "./Difficulty";
import { HeroChip, HeroPicker } from "./Hero";
import { Speech } from "./Hud";
import { Ember, Icon } from "./icons";
import { Logo } from "./Logo";
import { SettingsPanel } from "./Settings";
import { Workshop } from "./Workshop";

type Tab = "home" | "solo" | "crew" | "class" | "workshop" | "settings" | "story";

export function Menu({ game, s }: { game: Game; s: UiState }) {
  const [tab, setTab] = useState<Tab>("home");
  const p = game.profile;
  // The painting stands behind the first page only; the others show the hero on the island.
  useEffect(() => game.store.set({ title: tab === "home" }), [game, tab]);
  useEffect(() => () => game.store.set({ title: true }), [game]);
  const back = () => setTab("home");
  const stops: { tab: Tab | "battle"; name: string; note?: string }[] = [
    { tab: "solo", name: "Выйти в рейс", note: "В одиночку, три острова" },
    { tab: "crew", name: "Собрать отряд", note: "До четырёх игроков" },
    { tab: "battle", name: "Битва маяков", note: "Команда на команду, до 5 на 5" },
    { tab: "class", name: "Герой", note: CLASSES[p.cls].name },
    { tab: "workshop", name: "Мастерская", note: freePoints(p) > 0 ? `Свободных очков дерева: ${freePoints(p)}` : "Оружие, заклинания, дерево" },
    { tab: "story", name: "История", note: p.letters.length ? `Писем: ${p.letters.length} из ${LETTERS.length}` : undefined },
    { tab: "settings", name: "Настройки" },
  ];
  return (
    <div className={`menu menu-${tab}`}>
      <div className="menu-shade" />
      {tab === "home" && <Logo />}
      <div className="menu-col">
        {tab === "home" && (
          <>
            <p className="tagline">Звезда погасла. Ночной трамвай ещё ходит.</p>
            <nav className="route" aria-label="Меню">
              {stops.map((t) => <button key={t.tab} onClick={() => (t.tab === "battle" ? game.arena.openMenu() : setTab(t.tab))}><i /><b>{t.name}</b>{t.note && <small>{t.note}</small>}</button>)}
              {pc && <button onClick={() => pc?.quit()}><i /><b>Выйти из игры</b></button>}
            </nav>
            <Badge game={game} />
          </>
        )}
        {tab === "solo" && <Solo game={game} back={back} toHero={() => setTab("class")} />}
        {tab === "crew" && <Crew game={game} s={s} back={back} />}
        {tab === "class" && <Panel title="Кто выходит в рейс" back={back}><HeroPicker game={game} action={<><button className="primary" onClick={() => setTab("solo")}>Выйти в рейс</button><button className="secondary" onClick={() => setTab("crew")}>Собрать отряд</button></>} /></Panel>}
        {tab === "workshop" && <Workshop game={game} back={back} />}
        {tab === "settings" && <Panel title="Настройки" back={back}><SettingsPanel game={game} /></Panel>}
        {tab === "story" && <Story game={game} back={back} />}
        {s.error && <p className="error" role="alert">{s.error}<button onClick={() => game.store.set({ error: "" })}>Понятно</button></p>}
      </div>
      {s.line && <Speech line={s.line} />}
    </div>
  );
}

export function Panel({ title, back, side, children }: { title: string; back: () => void; side?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="panel">
      <header>
        <button className="back" onClick={back} aria-label="Назад"><Icon name="back" /></button>
        <h2>{title}</h2>
        {side}
      </header>
      {children}
    </section>
  );
}

/** Who is playing: the season ticket in the corner of the main menu. */
function Badge({ game }: { game: Game }) {
  const p = game.profile;
  const lvl = levelFromXp(p.xp);
  const from = xpForLevel(lvl);
  const to = xpForLevel(lvl + 1);
  return (
    <div className="plate badge" style={tone(PLAYER_COLORS[p.color])}>
      <Face who={p.cls} />
      <div>
        <b>{p.name}</b>
        <span>Уровень {lvl}, до следующего {to - p.xp}</span>
        <div className="meter"><i style={{ transform: `scaleX(${(p.xp - from) / (to - from)})` }} /></div>
      </div>
      <span className="purse" title="Угли: за них растёт мастерская"><Ember />{p.embers}</span>
    </div>
  );
}

function Solo({ game, back, toHero }: { game: Game; back: () => void; toHero: () => void }) {
  const [d, setD] = useState(Math.min(game.profile.maxDifficulty, DIFFICULTIES.length) - 1);
  return (
    <Panel title="Рейс в одиночку" back={back}>
      <p className="lead">Три острова, девять маяков, три хозяина. Минут пятнадцать, если не гаснуть.</p>
      <HeroChip game={game} change={toHero} />
      <h3>Какая ночь</h3>
      <Difficulty value={d} max={game.profile.maxDifficulty} onChange={setD} />
      <button className="primary go" onClick={() => game.startSolo(d)}>Отправиться</button>
    </Panel>
  );
}

function Story({ game, back }: { game: Game; back: () => void }) {
  const known = LETTERS.filter((l) => game.profile.letters.includes(l.id));
  const pages = BELTS.map((b) => b.note).filter((n) => game.profile.notes.includes(n.id));
  const dawns = DAWNS.slice(0, game.profile.dawn);
  const told = TALKS.filter((t) => game.profile.talks.includes(t.id));
  useEffect(() => () => game.voice.stop(), [game]);
  return (
    <Panel title="Почему темно" back={back}>
      <div className="scroll">
        <div className="story">
          <p>До того вечера у нас и слова такого не было, «темно». Вастро висела над самыми крышами, и мы писали ей мелом на черепице: про двойки, про кошку, про кто в кого влюблён. И к утру она, честное слово, всё знала.</p>
          <p>Мой папа, мастер Горн, чинил лампы. Когда она вдруг разгорелась, весь город побежал за ракушками, а он перестал спать. Решил, что она перегорит. И укрыл её медной крышкой, как укрывают ребёнка. Никто не подумал, что ей будет сниться. А сны полезли наружу, и мы зовём их Тишью: они ходят по островам и заглядывают в каждую лампу, пока та не погаснет.</p>
          <p>Кто в тот вечер смотрел вверх, так и стоит, белый, фарфоровый. А меня папа посадил в нулевой трамвай и сунул в руки фонарь. «Держи повыше, говорит, я следующим».</p>
          <p>Двадцать лет держу. По дороге посветила в лицо четверым, и они проснулись: у каждого, видно, осталось недоделанное дело. Теперь ездим вместе. Девять маяков, три хозяина островов, и в крышке на двадцать заклёпок меньше. А там, глядишь, и утро.</p>
          <p className="muted">Вера, вожатая</p>
          <button className="secondary" onClick={() => game.playIntro()}>Посмотреть вступление</button>
        </div>
        <h3>Рассветы: {dawns.length} из {DAWNS.length}</h3>
        {dawns.length === 0 && <p className="muted">В крышке сто сорок заклёпок. Каждая победа над Затмением срывает двадцать и дарит одно утро.</p>}
        <div className="diary">
          {dawns.map((d, i) => (
            <details key={d.title}>
              <summary>{i + 1}. {d.title}</summary>
              <p>{d.text}</p>
              {chapter(i + 1, game.profile.cls).map(([who, text], k) => <p key={k}><b>{SPEAKERS[who]}:</b> {text}</p>)}
            </details>
          ))}
          {dawns.length === DAWNS.length && <details><summary>{TENTH.title}</summary><p>{TENTH.text}</p></details>}
        </div>
        <h3>Письма мастера Горна: {known.length} из {LETTERS.length}</h3>
        {known.length === 0 && <p className="muted">На островах остались почтовые ящики. В них письма, которые никто не отправил.</p>}
        <div className="diary">
          {known.map((l) => (
            <details key={l.id}>
              <summary>{l.title}</summary>
              <p>{l.text}</p>
              <button className="secondary" onClick={() => game.voice.read(l)}>Послушать</button>
            </details>
          ))}
        </div>
        <h3>Листки из бездны: {pages.length} из {BELTS.length}</h3>
        {pages.length === 0 && <p className="muted">Под подземельями есть спуск ниже. Кто-то ходил туда до вас и оставлял записки в тайниках.</p>}
        <div className="diary">{pages.map((n) => <details key={n.id}><summary>{n.title}</summary><p>{n.text}</p></details>)}</div>
        <h3>Разговоры у костра: {told.length}</h3>
        {told.length === 0 && <p className="muted">Перед каждым островом трамвай стоит в лагере. Подсядь к Вере или к тому, кто греется у огня.</p>}
        <div className="diary">
          {told.map((t) => (
            <details key={t.id}>
              <summary>{SPEAKERS[t.who]}. {t.title}</summary>
              {t.lines.map(([who, text], i) => <p key={i}><b>{who === "me" ? "Ты" : SPEAKERS[who]}:</b> {text}</p>)}
            </details>
          ))}
        </div>
      </div>
    </Panel>
  );
}
