import { CLASS_IDS, CLASSES, type ClassId } from "@/game/data/classes";
import type { Game } from "@/game/game";
import { Icon } from "./icons";
import { Panel } from "./Menu";

const css = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
const pick = (game: Game, id: ClassId) => {
  if (game.profile.cls === id) return;
  game.audio.play("style_pick", { vol: 0.6 });
  game.updateProfile((p) => { p.cls = id; });
};

function Choice({ game }: { game: Game }) {
  return (
    <div className="classes" role="radiogroup" aria-label="Класс">
      {CLASS_IDS.map((id) => {
        const c = CLASSES[id];
        return (
          <button key={id} role="radio" aria-checked={game.profile.cls === id} style={{ "--c": css(c.color) } as React.CSSProperties} onClick={() => pick(game, id)}>
            <Icon name={c.skill.icon} /><b>{c.name}</b><small>{c.tag}</small>
          </button>
        );
      })}
    </div>
  );
}

/** Short version for the screens where a run begins. */
export function ClassRow({ game }: { game: Game }) {
  const c = CLASSES[game.profile.cls];
  return (
    <div className="class-row">
      <h3>Класс</h3>
      <Choice game={game} />
      <p className="muted"><b style={{ color: css(c.color) }}>{c.skill.name}.</b> {c.skill.desc}</p>
    </div>
  );
}

export function ClassPanel({ game, back }: { game: Game; back: () => void }) {
  const c = CLASSES[game.profile.cls];
  return (
    <Panel title="Класс" back={back}>
      <Choice game={game} />
      <div className="class-info" key={c.id} style={{ "--c": css(c.color) } as React.CSSProperties}>
        <p className="lead">{c.desc}</p>
        <dl>
          <div><dt><Icon name={c.skill.icon} /><kbd>V</kbd></dt><dd><b>{c.skill.name}</b><span>{c.skill.desc}. Перезарядка {c.skill.cd} с</span></dd></div>
          <div><dt><Icon name={c.icon} /></dt><dd><b>{c.passive.name}</b><span>{c.passive.desc}</span></dd></div>
        </dl>
        <ul className="traits">{c.traits.map((t) => <li key={t}>{t}</li>)}</ul>
        <p className="muted">У каждого класса своя ветка в дереве прокачки и свои карточки в забеге.</p>
      </div>
    </Panel>
  );
}
