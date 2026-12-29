import type { Settings } from "@/game/data/meta";
import { useEffect, useState } from "react";
import type { Game } from "@/game/game";
import { pc } from "@/lib/platform";

type NumKey = "sensitivity" | "fov" | "master" | "music" | "sfx" | "voice" | "shake";
const pct = (v: number) => `${Math.round(v * 100)}%`;
const SLIDERS: { k: NumKey; name: string; min: number; max: number; step: number; show: (v: number) => string }[] = [
  { k: "sensitivity", name: "Чувствительность мыши", min: 0.2, max: 3, step: 0.05, show: (v) => v.toFixed(2).replace(".", ",") },
  { k: "fov", name: "Угол обзора", min: 75, max: 115, step: 1, show: (v) => `${v}°` },
  { k: "master", name: "Общая громкость", min: 0, max: 1, step: 0.05, show: pct },
  { k: "music", name: "Музыка", min: 0, max: 1, step: 0.05, show: pct },
  { k: "sfx", name: "Звуки", min: 0, max: 1, step: 0.05, show: pct },
  { k: "voice", name: "Голоса", min: 0, max: 1, step: 0.05, show: pct },
  { k: "shake", name: "Тряска камеры", min: 0, max: 1.5, step: 0.1, show: pct },
];
const QUALITY: { id: Settings["quality"]; name: string }[] = [{ id: "low", name: "Низкая" }, { id: "medium", name: "Средняя" }, { id: "high", name: "Высокая" }];

export function SettingsPanel({ game }: { game: Game }) {
  const v = game.profile.settings;
  return (
    <div className="settings">
      {SLIDERS.map((s) => (
        <label key={s.k}>
          <span>{s.name}</span>
          <input type="range" min={s.min} max={s.max} step={s.step} value={v[s.k]} onChange={(e) => game.setSettings({ [s.k]: Number(e.target.value) })} />
          <output>{s.show(v[s.k])}</output>
        </label>
      ))}
      <div className="row">
        <span>Графика</span>
        <div className="seg" role="radiogroup" aria-label="Графика">
          {QUALITY.map((q) => <button key={q.id} role="radio" aria-checked={v.quality === q.id} onClick={() => game.setSettings({ quality: q.id, autoQuality: false })}>{q.name}</button>)}
        </div>
      </div>
      <label className="check"><input type="checkbox" checked={v.invertY} onChange={(e) => game.setSettings({ invertY: e.target.checked })} /> Перевернуть ось Y</label>
      <label className="check"><input type="checkbox" checked={v.intro} onChange={(e) => game.setSettings({ intro: e.target.checked })} /> Показывать вступление при каждом входе</label>
      <p className="settings-note">Видео, музыка и голос рассказчицы во вступлении созданы с помощью нейросетей.</p>
      {pc && <Fullscreen />}
    </div>
  );
}

function Fullscreen() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    void pc?.isFullscreen().then(setOn);
    return pc?.onFullscreen(setOn);
  }, []);
  return <label className="check"><input type="checkbox" checked={on} onChange={(e) => pc?.setFullscreen(e.target.checked)} /> Во весь экран <kbd>F11</kbd></label>;
}
