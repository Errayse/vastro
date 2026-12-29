import { useCallback, useEffect, useRef, useState } from "react";
import { INTRO, INTRO_FILM } from "@/game/data/intro";
import type { Game } from "@/game/game";
import { SPEAKERS } from "@/game/story";
import { DustText } from "./dust";
import { Logo } from "./Logo";

/** Matches the fade in globals.css. */
const LEAVE = 700;

/** The opening film over the sleeping menu. Browsers refuse sound before the first click, so there it waits for one. */
export function Intro({ game }: { game: Game }) {
  const film = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<"starting" | "waiting" | "playing" | "leaving">("starting");
  const [time, setTime] = useState(0);
  const words = useRef<HTMLParagraphElement>(null);
  const dust = useRef<HTMLCanvasElement>(null);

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

  useEffect(() => {
    const c = dust.current;
    const g = c?.getContext("2d");
    if (state !== "playing" || !c || !g || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    let drawn: DustText | undefined;
    let key = "";
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const now = film.current?.currentTime ?? 0;
      const line = INTRO.find((l) => now >= l.from && now < l.to);
      if (!line || !words.current) {
        if (key) g.clearRect(0, 0, c.width, c.height);
        key = "";
        return;
      }
      const k = Math.min(devicePixelRatio, 2);
      const width = Math.round(c.clientWidth * k);
      const height = Math.round(c.clientHeight * k);
      const next = `${line.from} ${width} ${height}`;
      if (next !== key) {
        key = next;
        if (c.width !== width || c.height !== height) Object.assign(c, { width, height });
        const css = getComputedStyle(words.current);
        drawn = new DustText({ width, height, size: Number.parseFloat(css.fontSize) * k, font: css.fontFamily }, line.text, line.who && SPEAKERS[line.who]);
      }
      drawn?.draw(g, now - line.from, line.to - now);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [state]);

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
      <canvas ref={dust} className="intro-dust" aria-hidden />
      <p ref={words} className="intro-line" aria-live="polite">{line && <span key={line.from}>{line.who && <b>{SPEAKERS[line.who]}</b>}{line.text}</span>}</p>
      {state !== "leaving" && <button className="intro-skip" onClick={leave}>Пропустить <kbd>Esc</kbd></button>}
    </section>
  );
}
