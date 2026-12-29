"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Game } from "@/game/game";
import { pc } from "@/lib/platform";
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
      const code = new URLSearchParams(window.location.search).get("room");
      if (!code) return;
      window.history.replaceState(null, "", window.location.pathname);
      void g.joinRoom(code);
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
  const click = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest("button")) game.audio.play("ui_click");
  };
  const hover = (e: React.PointerEvent) => {
    const b = (e.target as HTMLElement).closest("button");
    if (b && !b.contains(e.relatedTarget as Node | null)) game.audio.play("ui_hover", { vol: 0.5 });
  };
  return (
    <div className="ui" onClickCapture={click} onPointerOver={hover}>
      {(s.screen === "boot" || (s.screen === "menu" && (s.title || s.intro))) && <Title />}
      {s.screen === "boot" && (
        <div className="boot">
          <Logo lit={Math.min(s.loading, 0.999)} />
          <Loading at={s.loading} text={s.loadingText} />
        </div>
      )}
      {s.intro && <Intro game={game} />}
      {s.screen === "menu" && !s.intro && <Menu game={game} s={s} />}
      {s.screen === "lobby" && <Lobby game={game} s={s} />}
      {s.screen === "game" && <Hud game={game} s={s} />}
      {s.screen === "game" && <Modals game={game} s={s} />}
      {s.screen === "end" && <End game={game} s={s} />}
    </div>
  );
}
