import { useState } from "react";
import { CLASS_IDS, CLASSES } from "@/game/data/classes";
import { PLAYER_COLORS } from "@/game/data/meta";
import type { Game } from "@/game/game";
import type { UiState } from "@/game/store";
import { picture } from "@/lib/files";
import { siteOrigin, type InternetState } from "@/lib/platform";
import { tone } from "./art";
import { spaced } from "./Crew";
import { Difficulty } from "./Difficulty";
import { HeroPicker } from "./Hero";
import { Speech } from "./Hud";
import { Icon } from "./icons";
import { Kick } from "./Kick";
import { Panel } from "./Menu";
import { Workshop } from "./Workshop";

type View = "crew" | "class" | "workshop";

export function Lobby({ game, s }: { game: Game; s: UiState }) {
  const [view, setView] = useState<View>("crew");
  const l = s.lobby;
  if (!l) return null;
  const toCrew = () => setView("crew");
  return (
    <div className={`menu menu-${view === "crew" ? "lobby" : view}`}>
      <div className="menu-shade" />
      <div className="menu-col">
        {view === "workshop" && <Workshop game={game} back={toCrew} />}
        {view === "class" && <Panel title="Кто выходит в рейс" back={toCrew}><HeroPicker game={game} action={<button className="primary" onClick={toCrew}>Готово</button>} /></Panel>}
        {view === "crew" && (
          <Panel title="На станции" back={() => game.toMenu()}>
            <Invites s={s} lobby={l} />
            {s.link === "relay" && <p className="muted">{l.place === "pc" ? "Прямой канал не открылся, данные идут через компьютер хоста." : "Прямой путь к хосту закрыт, играем через сервер."}</p>}
            {s.link === "stalled" && <p className="link-lost" role="status">Связь прервалась. Переподключаемся</p>}
            <ul className="seats">
              {Array.from({ length: 4 }, (_, i) => {
                const p = l.players[i];
                if (!p) return <li key={`e${i}`} className="seat seat-free"><span>Свободное место</span></li>;
                const c = CLASSES[p.cls ?? CLASS_IDS[0]];
                return (
                  <li key={p.slot} className={`seat ${p.slot === l.mySlot ? "seat-mine" : ""}`} style={tone(c.color)}>
                    <img src={picture(`class_${c.id}.webp`)} alt="" draggable={false} />
                    <div><b style={{ color: `#${(PLAYER_COLORS[p.color] ?? PLAYER_COLORS[0]).toString(16).padStart(6, "0")}` }}>{p.name}</b><span>{c.name}, уровень {p.level}</span></div>
                    {l.isHost && p.slot !== l.mySlot && <Kick game={game} slot={p.slot} name={p.name} />}
                  </li>
                );
              })}
            </ul>
            <h3>Какая ночь</h3>
            <Difficulty value={l.difficulty} max={l.isHost ? game.profile.maxDifficulty : l.difficulty + 1} onChange={l.isHost ? (d) => game.setDifficulty(d) : undefined} />
            <div className="actions">
              {l.isHost ? <button className="primary go" onClick={() => game.startRun()}>Отправиться</button> : <p className="lead">Ждём, пока хост даст сигнал</p>}
              <button className="secondary" onClick={() => setView("class")}>Сменить героя</button>
              <button className="secondary" onClick={() => setView("workshop")}>Мастерская</button>
            </div>
          </Panel>
        )}
      </div>
      {s.line && <Speech line={s.line} />}
    </div>
  );
}

const INTERNET: Record<InternetState, string> = {
  checking: "Просим роутер пустить друзей из интернета. Это до десяти секунд.",
  open: "",
  cgnat: "По интернету к этому компьютеру не войти: провайдер не дал ему собственного адреса. Пусть отряд создаст кто-то другой, или создай его через сайт.",
  "no-upnp": "Роутер не открыл порт для интернета. Включи в нём UPnP, пусть отряд создаст кто-то другой, или создай его через сайт.",
};

/** What to send to friends. A crew on this PC has a code for every network that leads to it. */
function Invites({ s, lobby }: { s: UiState; lobby: NonNullable<UiState["lobby"]> }) {
  if (lobby.place === "site") {
    return (
      <div className="invites">
        <Invite label="Код отряда" code={lobby.code} />
        <Copy what={`${siteOrigin()}/?room=${lobby.code}`} name="Скопировать ссылку" />
      </div>
    );
  }
  if (!lobby.isHost || !s.crew) return <div className="invites"><Invite label="Код отряда" code={lobby.code} /></div>;
  const { codes, internet } = s.crew;
  const offline = !codes.lan && !codes.internet && codes.other.length === 0;
  return (
    <div className="invites">
      {codes.internet && <Invite label="Для друзей из интернета" code={codes.internet} />}
      {codes.lan && <Invite label="Для твоей сети" code={codes.lan} />}
      {codes.other.map((o) => <Invite key={o.code} label={`Через ${o.network}`} code={o.code} />)}
      {offline && <p className="muted" role="status">Компьютер не подключён к сети, позвать друзей пока нельзя.</p>}
      {!offline && INTERNET[internet] && <p className="muted" role="status">{INTERNET[internet]}</p>}
    </div>
  );
}

function Invite({ label, code }: { label: string; code: string }) {
  return (
    <div className="plate invite">
      <span>{label}</span>
      <b className={code.length > 5 ? "long" : ""}>{spaced(code)}</b>
      <Copy what={spaced(code)} name="Скопировать" />
    </div>
  );
}

function Copy({ what, name }: { what: string; name: string }) {
  const [state, setState] = useState<"idle" | "done" | "hand">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(what);
      setState("done");
      setTimeout(() => setState("idle"), 1800);
    } catch {
      setState("hand");
    }
  };
  if (state === "hand") return <span className="link-text">{what}</span>;
  return <button className="secondary" onClick={() => void copy()}><Icon name="copy" />{state === "done" ? "Скопировано" : name}</button>;
}
