import { useState } from "react";
import { PLAYER_COLORS } from "@/game/data/meta";
import { CLASS_IDS, CLASSES } from "@/game/data/classes";
import type { Game } from "@/game/game";
import type { UiState } from "@/game/store";
import { siteOrigin } from "@/lib/platform";
import { ClassRow } from "./Classes";
import { Difficulty } from "./Difficulty";
import { Workshop } from "./Workshop";

export function Lobby({ game, s }: { game: Game; s: UiState }) {
  const [copied, setCopied] = useState(false);
  const [byHand, setByHand] = useState(false);
  const [gear, setGear] = useState(false);
  const l = s.lobby;
  if (!l) return null;
  const link = `${siteOrigin()}/?room=${l.code}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setByHand(true);
    }
  };
  return (
    <div className={`menu ${gear ? "menu-workshop" : "menu-lobby"}`}>
      <div className="menu-shade" />
      <div className="menu-col">
        {gear ? <Workshop game={game} back={() => setGear(false)} /> : (
          <section className="panel">
            <header><button className="back" aria-label="Выйти из отряда" onClick={() => game.toMenu()}>←</button><h2>На станции</h2></header>
            <div className="code">
              <span>Код отряда</span>
              <b>{l.code}</b>
              {s.link === "relay" && <span>Прямой путь к хосту закрыт, играем через сервер</span>}
              {s.link === "stalled" && <span className="link-lost" role="status">Связь прервалась. Переподключаемся</span>}
              <button className="secondary" onClick={() => void copy()}>{copied ? "Ссылка скопирована" : "Скопировать ссылку"}</button>
              {byHand && <span className="link-text">{link}</span>}
            </div>
            <ul className="crew">
              {Array.from({ length: 4 }, (_, i) => {
                const p = l.players[i];
                return p ? (
                  <li key={p.slot}><i style={{ background: `#${(PLAYER_COLORS[p.color] ?? PLAYER_COLORS[0]).toString(16).padStart(6, "0")}` }} /><b>{p.name}</b><span>{CLASSES[p.cls ?? CLASS_IDS[0]].name}, уровень {p.level}{p.slot === l.mySlot ? ", это ты" : ""}</span></li>
                ) : <li key={`e${i}`} className="empty">Свободное место</li>;
              })}
            </ul>
            <ClassRow game={game} />
            <h3>Сложность</h3>
            <Difficulty value={l.difficulty} max={l.isHost ? game.profile.maxDifficulty : l.difficulty + 1} onChange={l.isHost ? (d) => game.setDifficulty(d) : undefined} />
            <div className="actions">
              {l.isHost ? <button className="primary" onClick={() => game.startRun()}>Отправиться</button> : <p className="lead">Ждём, пока вожатый даст сигнал</p>}
              <button className="secondary" onClick={() => setGear(true)}>Мастерская</button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
