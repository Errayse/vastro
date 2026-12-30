import { BATTLE_BINDS, BINDS, canBind, keyOf, label, rebind, type Bind } from "@/game/data/binds";
import { AIMS, type AimColor, type Settings } from "@/game/data/meta";
import { useEffect, useRef, useState } from "react";
import type { Game } from "@/game/game";
import { pc } from "@/lib/platform";
import { tone } from "./art";

type NumKey = "sensitivity" | "fov" | "master" | "music" | "sfx" | "voice" | "shake" | "aimSize" | "hud";
interface Slider { k: NumKey; name: string; min: number; max: number; step: number; show: (v: number) => string }
const pct = (v: number) => `${Math.round(v * 100)}%`;
const loud = (k: NumKey, name: string): Slider => ({ k, name, min: 0, max: 1, step: 0.05, show: pct });
const MOUSE: Slider = { k: "sensitivity", name: "Чувствительность мыши", min: 0.2, max: 3, step: 0.05, show: (v) => v.toFixed(2).replace(".", ",") };
const LOOK: Slider[] = [
  { k: "fov", name: "Угол обзора", min: 75, max: 115, step: 1, show: (v) => `${v}°` },
  { k: "shake", name: "Тряска камеры", min: 0, max: 1.5, step: 0.1, show: pct },
  { k: "hud", name: "Интерфейс в рейсе", min: 0.8, max: 1.2, step: 0.05, show: pct },
];
const AIM: Slider = { k: "aimSize", name: "Размер", min: 0.6, max: 2, step: 0.1, show: pct };
const GROUPS: [string, readonly Bind[]][] = [
  ["Движение", ["up", "left", "down", "right", "jump", "dash", "slide"]],
  ["Бой", ["fire", "aim", "trick", "spell1", "spell2", "skill", "reload", "swap"]],
  ["Остальное", ["use", "perks", "map", "flare"]],
  ["Битва маяков", BATTLE_BINDS],
];
const SOUND: Slider[] = [loud("master", "Общая громкость"), loud("music", "Музыка"), loud("sfx", "Звуки"), loud("voice", "Голоса")];
const INKS: Record<AimColor, string> = { cream: "Кремовый", mint: "Мятный", sky: "Голубой", rose: "Розовый", sun: "Жёлтый" };
const QUALITY: { id: Settings["quality"]; name: string }[] = [{ id: "low", name: "Низкая" }, { id: "medium", name: "Средняя" }, { id: "high", name: "Высокая" }];

type Part = "keys" | "look" | "sound";
const PARTS: { id: Part; name: string }[] = [{ id: "keys", name: "Управление" }, { id: "look", name: "Экран" }, { id: "sound", name: "Звук" }];

export function SettingsPanel({ game }: { game: Game }) {
  const [part, setPart] = useState<Part>("keys");
  const v = game.profile.settings;
  const slider = (s: Slider) => (
    <label key={s.k}>
      <span>{s.name}</span>
      <input type="range" min={s.min} max={s.max} step={s.step} value={v[s.k]} style={{ "--v": (v[s.k] - s.min) / (s.max - s.min) } as React.CSSProperties} onChange={(e) => game.setSettings({ [s.k]: Number(e.target.value) })} />
      <output>{s.show(v[s.k])}</output>
    </label>
  );
  return (
    <div className="settings-box">
      <div className="seg" role="tablist" aria-label="Раздел настроек">
        {PARTS.map((p) => <button key={p.id} role="tab" aria-selected={part === p.id} onClick={() => setPart(p.id)}>{p.name}</button>)}
      </div>
      <div className="settings scroll" key={part}>
        {part === "keys" && (
          <>
            <div className="sheet">
              {slider(MOUSE)}
              <label className="check"><span>Перевернуть ось Y</span><input type="checkbox" checked={v.invertY} onChange={(e) => game.setSettings({ invertY: e.target.checked })} /></label>
            </div>
            <Binds game={game} />
          </>
        )}
        {part === "look" && (
          <>
            <div className="sheet">
              <div className="wide">
                <span>Графика</span>
                <div className="seg" role="radiogroup" aria-label="Графика">
                  {QUALITY.map((q) => <button key={q.id} role="radio" aria-checked={v.quality === q.id} onClick={() => game.setSettings({ quality: q.id, autoQuality: false })}>{q.name}</button>)}
                </div>
              </div>
              {LOOK.map(slider)}
              {pc && <Fullscreen />}
              <label className="check"><span>Вступление при входе</span><input type="checkbox" checked={v.intro} onChange={(e) => game.setSettings({ intro: e.target.checked })} /></label>
            </div>
            <p className="settings-note">Вступление можно пересмотреть и в «Истории». Его видео, музыка и голос рассказчицы созданы с помощью нейросетей.</p>
            <section>
              <h3>Прицел</h3>
              <div className="sheet">
                {slider(AIM)}
                <div className="wide">
                  <span>Цвет</span>
                  <div className="inks" role="radiogroup" aria-label="Цвет прицела">
                    {(Object.keys(AIMS) as AimColor[]).map((c) => (
                      <button key={c} role="radio" aria-checked={v.aim === c} aria-label={INKS[c]} title={INKS[c]} style={tone(AIMS[c])} onClick={() => game.setSettings({ aim: c })}>
                        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2v5M10 13v5M2 10h5M13 10h5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></svg>
                      </button>
                    ))}
                  </div>
                </div>
                <label className="check"><span>Числа урона</span><input type="checkbox" checked={v.numbers} onChange={(e) => game.setSettings({ numbers: e.target.checked })} /></label>
              </div>
            </section>
          </>
        )}
        {part === "look" && <StallLog game={game} />}
        {part === "sound" && <div className="sheet">{SOUND.map(slider)}</div>}
      </div>
    </div>
  );
}

/** The game notes every pause by itself, so the player only has to send the file. */
function StallLog({ game }: { game: Game }) {
  const { count } = game.stalls;
  const save = () => {
    const url = URL.createObjectURL(new Blob([game.stallReport()], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "vastro-podvisaniya.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  return (
    <section>
      <h3>Подвисания</h3>
      <div className="sheet">
        <div className="wide"><span>Замечено с запуска игры: {count}</span><button className="link" onClick={save}>Сохранить запись</button></div>
      </div>
    </section>
  );
}

/** Every action with its key. A click waits for the next key or mouse button; a taken key trades places. */
function Binds({ game }: { game: Game }) {
  const [wait, setWait] = useState<Bind | null>(null);
  const [note, setNote] = useState("");
  const { keys } = game.profile.settings;
  const now = useRef(keys);
  now.current = keys;
  useEffect(() => {
    if (!wait) return;
    const take = (code: string) => {
      setWait(null);
      if (code === "Escape") return setNote("");
      if (!canBind(code, !!pc)) {
        return setNote(code.startsWith("Control") ? "Ctrl вместе с W закрывает вкладку браузера. Выбери другую клавишу." : "Эта клавиша занята игрой или системой. Выбери другую.");
      }
      const old = now.current;
      const next = rebind(old, wait, code);
      const moved = BINDS.find((b) => b.id !== wait && keyOf(old, b.id) !== keyOf(next, b.id));
      game.setSettings({ keys: next });
      setNote(moved ? `Клавиша была занята, поэтому «${moved.name}» теперь на ${label(next, moved.id)}.` : "");
    };
    const stop = (e: Event) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const key = (e: KeyboardEvent) => {
      stop(e);
      if (!e.repeat) take(e.code);
    };
    const mouse = (e: MouseEvent) => {
      stop(e);
      // The rest of this click must not press the button under the cursor or lead the page back.
      const types = ["mouseup", "click", "auxclick", "contextmenu"];
      window.addEventListener("mouseup", () => setTimeout(() => types.forEach((t) => window.removeEventListener(t, stop, true)), 50), { capture: true, once: true });
      for (const t of types) window.addEventListener(t, stop, true);
      take(`Mouse${e.button}`);
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("mousedown", mouse, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("mousedown", mouse, true);
    };
  }, [wait, game]);
  return (
    <>
      {GROUPS.map(([name, ids]) => (
        <section key={name}>
          <h3>{name}</h3>
          <ul className="sheet">
            {BINDS.filter((b) => ids.includes(b.id)).map((b) => (
              <li key={b.id} className="wide">
                <span>{b.name}</span>
                <button className={keyOf(keys, b.id) === b.key ? "bind" : "bind bind-moved"} aria-pressed={wait === b.id} aria-label={`${b.name}: ${label(keys, b.id)}`} onClick={() => { setNote(""); setWait(b.id); }}>{wait === b.id ? "…" : label(keys, b.id)}</button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {Object.keys(keys).length > 0 && <button className="link" onClick={() => { setNote(""); game.setSettings({ keys: {} }); }}>Вернуть обычные клавиши</button>}
      <div role="status" className={wait || note ? "binds-note" : ""}>{wait ? "Нажми клавишу или кнопку мыши. Esc отменит." : note}</div>
    </>
  );
}

function Fullscreen() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    void pc?.isFullscreen().then(setOn);
    return pc?.onFullscreen(setOn);
  }, []);
  return <label className="check"><span>Во весь экран <kbd>F11</kbd></span><input type="checkbox" checked={on} onChange={(e) => pc?.setFullscreen(e.target.checked)} /></label>;
}
