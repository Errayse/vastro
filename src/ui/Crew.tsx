import { useEffect, useState } from "react";
import type { Game } from "@/game/game";
import type { UiState } from "@/game/store";
import { pc } from "@/lib/platform";
import type { RoomInfo } from "@/net/types";
import { Panel } from "./Menu";

/** Long invites are easier to read and to type in groups of five. */
export const spaced = (code: string) => (code.length > 5 ? (code.replace(/[\s-]/g, "").match(/.{1,5}/g) ?? []).join("-") : code);

export function Crew({ game, s, back }: { game: Game; s: UiState; back: () => void }) {
  const [code, setCode] = useState("");
  const [open, setOpen] = useState(!!pc);
  const [site, setSite] = useState(!pc);
  useEffect(() => {
    void game.refreshRooms();
    const t = setInterval(() => void game.refreshRooms(), 5000);
    return () => clearInterval(t);
  }, [game]);
  const busy = s.busy !== "";
  return (
    <Panel title="Отряд до четырёх" back={() => { if (busy) game.leave(); back(); }}>
      <div className="crew-doors">
        <section className="plate door">
          <h3>Создать свой</h3>
          {pc && (
            <div className="seg" role="radiogroup" aria-label="Где собрать отряд">
              <button role="radio" aria-checked={!site} onClick={() => setSite(false)}>Без сервера</button>
              <button role="radio" aria-checked={site} onClick={() => setSite(true)}>Через сайт</button>
            </div>
          )}
          <p className="muted">{site ? "Друзья войдут по короткому коду или по ссылке из браузера." : "Отряд живёт на этом компьютере. Друзья в одной сети увидят его в списке, остальным отправь код. Если Windows спросит про доступ к сети, разреши, иначе никто не войдёт."}</p>
          <label className="check"><input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} /> Показывать в списке отрядов</label>
          <button className="primary" disabled={busy} onClick={() => void game.createRoom(open, site ? "site" : "pc")}>{s.busy || "Создать отряд"}</button>
        </section>
        <form className="plate door" onSubmit={(e) => { e.preventDefault(); if (code.trim()) void game.joinRoom(code); }}>
          <h3>Войти к другу</h3>
          <p className="muted">Код хост видит на экране отряда.</p>
          <input id="code" aria-label="Код отряда" placeholder="Код отряда" value={code} maxLength={32} autoComplete="off" spellCheck={false} onChange={(e) => setCode(e.target.value.toUpperCase())} />
          <button className="secondary" disabled={busy || !code.trim()}>Войти</button>
        </form>
      </div>
      {pc && <Rooms game={game} busy={busy} title="В твоей сети" list={s.nearby && s.nearby.filter((r) => !r.arena)} empty="Рядом никого. Отряды из той же сети появятся здесь сами." />}
      <Rooms game={game} busy={busy} title="Открытые отряды на сайте" list={s.rooms} empty="Сейчас никто не ждёт. Создай свой отряд и позови друзей." />
    </Panel>
  );
}

function Rooms({ game, busy, title, list, empty }: { game: Game; busy: boolean; title: string; list: RoomInfo[] | null; empty: string }) {
  return (
    <section className="rooms">
      <h3>{title}</h3>
      {list === null && <p className="muted">Смотрим расписание</p>}
      {list?.length === 0 && <p className="muted">{empty}</p>}
      <ul>
        {list?.map((r) => (
          <li key={r.code}>
            <button disabled={busy || r.players >= 4} onClick={() => void game.joinRoom(r.code)}>
              <b>{r.name}</b>
              <span>{r.inRun ? `В рейсе, остров ${r.stage + 1}` : "На станции"}</span>
              <em>{r.players}/4</em>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
