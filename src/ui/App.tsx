"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Game } from "@/game/game";
import { pc } from "@/lib/platform";
import { Battle } from "./arena/Battle";
import { End } from "./End";
import { Hud } from "./Hud";
import { Intro } from "./Intro";
import { Loading } from "./Loading";
import { Lobby } from "./Lobby";
import { Logo } from "./Logo";
import { Menu } from "./Menu";
import { Modals } from "./Modals";
import { Title } from "./Title";

export function App() {
  const gl = useRef<HTMLCanvasElement>(null);
  const hud = useRef<HTMLCanvasElement>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [failed, setFailed] = useState("");

  useEffect(() => {
    if (!gl.current || !hud.current) return;
    let g: Game;
    try {
      g = new Game(gl.current, hud.current);
    } catch (e) {
      console.error(e);
      setFailed(pc
        ? "Видеокарта не дала доступ к WebGL 2. Обнови её драйвер и перезапусти игру."
        : "Браузер не дал доступ к WebGL 2. Включи аппаратное ускорение в настройках или открой игру в свежем Chrome, Edge или Firefox.");
      return;
    }
    if (process.env.NODE_ENV !== "production") Object.assign(window, { vastro: g.debug() });
    setGame(g);
    g.boot().then(() => {
      const query = new URLSearchParams(window.location.search);
      const code = query.get("room");
      const battle = query.get("battle");
      if (!code && !battle) return;
      window.history.replaceState(null, "", window.location.pathname);
      if (code) void g.joinRoom(code);
      else if (battle) {
        g.arena.openMenu();
        void g.arena.join(battle);
      }
    }).catch((e: unknown) => {
      console.error(e);
      setFailed(pc ? "Не удалось загрузить игру. Перезапусти её." : "Не удалось загрузить игру. Проверь соединение и обнови страницу.");
    });
    return () => g.dispose();
  }, []);

  return (
    <main className="stage">
      <canvas ref={gl} className="gl" />
      <canvas ref={hud} className="overlay" />
      {failed ? <div className="boot"><Title /><Logo lit={0} /><p className="boot-error" role="alert">{failed}</p></div> : game && <Screens game={game} />}
    </main>
  );
}

function Screens({ game }: { game: Game }) {
  const s = useSyncExternalStore(game.store.subscribe, game.store.get, game.store.get);
  const battle = useSyncExternalStore(game.arena.store.subscribe, game.arena.store.get, game.arena.store.get);
  const click = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest("button")) game.audio.play("ui_click");
  };
  const hover = (e: React.PointerEvent) => {
    const b = (e.target as HTMLElement).closest("button");
    if (b && !b.contains(e.relatedTarget as Node | null)) game.audio.play("ui_hover", { vol: 0.5 });
  };
  return (
    <div className="ui" onClickCapture={click} onPointerOver={hover}>
      {(s.screen === "boot" || (s.screen === "menu" && (s.intro || (s.title && battle.screen === "off")))) && <Title />}
      {s.screen === "boot" && (
        <div className="boot">
          <Logo lit={Math.min(s.loading, 0.999)} />
          <Loading at={s.loading} text={s.loadingText} />
        </div>
      )}
      {s.intro && <Intro game={game} />}
      {s.screen === "menu" && !s.intro && (battle.screen === "off" ? <Menu game={game} s={s} /> : <Battle game={game} s={s} a={battle} />)}
      {s.screen === "lobby" && <Lobby game={game} s={s} />}
      {s.screen === "game" && <Hud game={game} s={s} />}
      {s.screen === "game" && <Modals game={game} s={s} />}
      {s.wait !== null && !s.intro && s.screen !== "boot" && !(s.screen === "menu" && s.title && battle.screen === "off") && (
        <div className="boot veil"><Loading at={s.wait} text="Готовим место. В первый раз это дольше" /></div>
      )}
      {s.screen === "end" && <End game={game} s={s} />}
    </div>
  );
}
