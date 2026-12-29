import { useCallback, useEffect, useRef, useState } from "react";
import { INTRO, INTRO_FILM } from "@/game/data/intro";
import type { Game } from "@/game/game";
import { SPEAKERS } from "@/game/story";
import { Logo } from "./Logo";

/** Matches the fade in globals.css. */
const LEAVE = 700;

/** The opening film over the sleeping menu. Browsers refuse sound before the first click, so there it waits for one. */
export function Intro({ game }: { game: Game }) {
  const film = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<"starting" | "waiting" | "playing" | "leaving">("starting");
  const [time, setTime] = useState(0);

  const leave = useCallback(() => setState("leaving"), []);
  const start = useCallback(() => {
    const v = film.current;
    if (!v) return;
    v.volume = game.profile.settings.master;
    v.play().then(() => setState((s) => (s === "leaving" ? s : "playing")), (e: unknown) => {
      // Anything but a wish for a click means that there is nothing to show.
      if (e instanceof DOMException && e.name === "NotAllowedError") setState("waiting");
      else if (!(e instanceof DOMException && e.name === "AbortError")) leave();
    });
  }, [game, leave]);

  useEffect(start, [start]);
  useEffect(() => {
    if (state !== "leaving") return;
    // The sound goes down together with the picture.
    const v = film.current;
    const from = v?.volume ?? 0;
    const began = performance.now();
    const t = setInterval(() => {
      const k = Math.min(1, (performance.now() - began) / LEAVE);
      if (v) v.volume = from * (1 - k);
      if (k < 1) return;
      clearInterval(t);
      game.endIntro();
    }, 30);
    return () => clearInterval(t);
  }, [state, game]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.repeat || !["Escape", "Space", "Enter"].includes(e.code)) return;
      e.preventDefault();
      if (state === "waiting" && e.code !== "Escape") start();
      else leave();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [state, start, leave]);

  const line = state === "playing" ? INTRO.find((c) => time >= c.from && time < c.to) : undefined;
  return (
    <section className={`intro intro-${state}`} aria-label="Вступление">
      <video ref={film} src={INTRO_FILM} preload="auto" playsInline onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)} onEnded={leave} onError={leave} />
      {state === "waiting" && (
        <div className="intro-gate">
          <Logo />
          <button className="primary go" autoFocus onClick={start}>Начать</button>
        </div>
      )}
      <p className="intro-line" aria-live="polite">{line && <span key={line.from}>{line.who && <b>{SPEAKERS[line.who]}</b>}{line.text}</span>}</p>
      {state !== "leaving" && <button className="intro-skip" onClick={leave}>Пропустить <kbd>Esc</kbd></button>}
    </section>
  );
}
