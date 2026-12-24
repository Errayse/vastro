import { useEffect, useState } from "react";
import { LETTERS } from "@/game/data/story";
import { DIFFICULTIES, levelFromXp, PLAYER_COLORS, xpForLevel } from "@/game/data/meta";
import type { Game } from "@/game/game";
import type { UiState } from "@/game/store";
import { CLASSES } from "@/game/data/classes";
import { pc } from "@/lib/platform";
import { ClassPanel, ClassRow } from "./Classes";
import { Difficulty } from "./Difficulty";
import { Ember } from "./icons";
import { SettingsPanel } from "./Settings";
import { Workshop } from "./Workshop";

type Tab = "home" | "solo" | "crew" | "class" | "workshop" | "settings" | "story";

export function Menu({ game, s }: { game: Game; s: UiState }) {
  const [tab, setTab] = useState<Tab>("home");
  const p = game.profile;
  const lvl = levelFromXp(p.xp);
  const back = () => setTab("home");
  return (
    <div className={`menu menu-${tab}`}>
      <div className="menu-shade" />
      <div className="menu-col">
        {tab === "home" && (
          <>
            <h1 className="wordmark">Вастро</h1>
            <p className="tagline">Звезда погасла. Ночной трамвай ещё ходит.</p>
            <nav className="nav">
              <button onClick={() => setTab("solo")}>Выйти в рейс</button>
              <button onClick={() => setTab("crew")}>Собрать отряд</button>
              <button onClick={() => setTab("class")}>Класс <small>{CLASSES[p.cls].name}</small></button>
              <button onClick={() => setTab("workshop")}>Мастерская</button>
              <button onClick={() => setTab("story")}>История</button>
              <button onClick={() => setTab("settings")}>Настройки</button>
              {pc && <button onClick={() => pc?.quit()}>Выйти из игры</button>}
            </nav>
            <div className="who">
              <i style={{ background: `#${PLAYER_COLORS[p.color].toString(16).padStart(6, "0")}` }} />
              <div>
                <b>{p.name}</b>
                <span>Уровень {lvl}, до следующего {xpForLevel(lvl + 1) - p.xp}</span>
              </div>
              <span className="purse"><Ember />{p.embers}</span>
            </div>
          </>
        )}
        {tab === "solo" && <Solo game={game} back={back} />}
        {tab === "crew" && <Crew game={game} s={s} back={back} />}
        {tab === "class" && <ClassPanel game={game} back={back} />}
        {tab === "workshop" && <Workshop game={game} back={back} />}
        {tab === "settings" && <Panel title="Настройки" back={back}><SettingsPanel game={game} /></Panel>}
        {tab === "story" && <Story game={game} back={back} />}
        {s.error && <p className="error" role="alert">{s.error}<button onClick={() => game.store.set({ error: "" })}>Понятно</button></p>}
      </div>
    </div>
  );
}

export function Panel({ title, back, children }: { title: string; back: () => void; children: React.ReactNode }) {
  return (
    <section className="panel">
      <header>
        <button className="back" onClick={back} aria-label="Назад">←</button>
        <h2>{title}</h2>
      </header>
      {children}
    </section>
  );
}

function Solo({ game, back }: { game: Game; back: () => void }) {
  const [d, setD] = useState(Math.min(game.profile.maxDifficulty, DIFFICULTIES.length) - 1);
  return (
    <Panel title="Рейс в одиночку" back={back}>
      <p className="lead">Три острова, девять маяков, три хозяина. Минут пятнадцать, если не гаснуть.</p>
      <ClassRow game={game} />
      <h3>Сложность</h3>
      <Difficulty value={d} max={game.profile.maxDifficulty} onChange={setD} />
      <button className="primary" onClick={() => game.startSolo(d)}>Отправиться</button>
    </Panel>
  );
}

function Crew({ game, s, back }: { game: Game; s: UiState; back: () => void }) {
  const [code, setCode] = useState("");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    void game.refreshRooms();
    const t = setInterval(() => void game.refreshRooms(), 5000);
    return () => clearInterval(t);
  }, [game]);
  const busy = s.busy !== "";
  return (
    <Panel title="Отряд до четырёх" back={back}>
      <div className="crew-make">
        <button className="primary" disabled={busy} onClick={() => void game.createRoom(open)}>{s.busy || "Создать отряд"}</button>
        <label className="check"><input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} /> Виден всем в списке</label>
      </div>
      <form className="join" onSubmit={(e) => { e.preventDefault(); if (code.trim()) void game.joinRoom(code); }}>
        <label htmlFor="code">Код отряда</label>
        <div>
          <input id="code" value={code} maxLength={8} autoComplete="off" spellCheck={false} onChange={(e) => setCode(e.target.value.toUpperCase())} />
          <button className="secondary" disabled={busy || !code.trim()}>Войти</button>
        </div>
      </form>
      <h3>Открытые отряды</h3>
      {s.rooms === null && <p className="muted">Смотрим расписание</p>}
      {s.rooms?.length === 0 && <p className="muted">Сейчас никто не ждёт. Создай свой отряд и отправь друзьям ссылку.</p>}
      <ul className="rooms">
        {s.rooms?.map((r) => (
          <li key={r.code}>
            <button disabled={busy || r.players >= 4} onClick={() => void game.joinRoom(r.code)}>
              <b>{r.name}</b>
              <span>{r.inRun ? `В рейсе, остров ${r.stage + 1}` : "На станции"}</span>
              <em>{r.players}/4</em>
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Story({ game, back }: { game: Game; back: () => void }) {
  const known = LETTERS.filter((l) => game.profile.letters.includes(l.id));
  return (
    <Panel title="Почему темно" back={back}>
      <div className="story">
        <p>Вастро светила островам тысячу лет, а потом треснула и погасла. Никто не слышал взрыва. Была только тишина, и из неё вышла Тишь: мотыльки, плакальщицы, пустые звонари. Они пьют любой свет, какой находят.</p>
        <p>Люди ушли. Остались фонарщики, фарфоровые автоматы с тёплым фитилём внутри. Их сделали зажигать лампы на бульварах, и другой работы они не знают.</p>
        <p>Каждую ночь Вера выводит трамвай номер ноль. Рельсы до самого неба проложил её отец, мастер Горн, и однажды он не вернулся. Трамвай уходит с последней станции к парящим островам. На каждом стоят три маяка. Когда загорается маяк, в мёртвой звезде над головой теплеет ещё одна трещина.</p>
        <p>Девять маяков. Три хозяина островов. Потом рассвет, если повезёт.</p>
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
    </Panel>
  );
}
