import { label } from "@/game/data/binds";
import { CLASS_IDS, CLASSES, type ClassId } from "@/game/data/classes";
import { kitOf } from "@/game/data/meta";
import { SPELLS } from "@/game/data/spells";
import { WEAPONS } from "@/game/data/weapons";
import type { Game } from "@/game/game";
import { Art, Face, Gun, Lamps, tone } from "./art";

const GAUGES = ["Здоровье", "Скорость", "Оружие", "Заклинания"] as const;

function pick(game: Game, id: ClassId) {
  if (game.profile.cls === id) return;
  game.audio.play("style_pick", { vol: 0.6 });
  game.updateProfile((p) => { p.cls = id; });
  game.voice.greet();
}

/** The four heroes side by side and everything about the chosen one. */
export function HeroPicker({ game, action }: { game: Game; action: React.ReactNode }) {
  const c = CLASSES[game.profile.cls];
  return (
    <div className="heroes">
      <div className="posters" role="radiogroup" aria-label="Герой">
        {CLASS_IDS.map((id) => {
          const h = CLASSES[id];
          return (
            <button key={id} className="poster" role="radio" aria-checked={id === c.id} style={tone(h.color)} onClick={() => pick(game, id)}>
              <img src={`/ui/class_${id}.webp`} alt="" draggable={false} />
              <span className="poster-name"><b>{h.name}</b><small>{h.tag}</small></span>
            </button>
          );
        })}
      </div>
      <section className="plate dossier" style={tone(c.color)} key={c.id} aria-label={c.name}>
        <p className="dossier-lead">{c.desc}</p>
        <dl className="gauges">
          {GAUGES.map((name, i) => <div key={name}><dt>{name}</dt><dd><Lamps n={c.gauge[i]} max={5} label={name} /></dd></div>)}
        </dl>
        <div className="knack">
          <Art id={c.id} />
          <div><b>{c.skill.name}<kbd>{label(game.profile.settings.keys, "skill")}</kbd></b><span>{c.skill.desc}. Раз в {c.skill.cd} с</span></div>
        </div>
        <div className="knack">
          <Art id={`pass_${c.id}`} />
          <div><b>{c.passive.name}</b><span>{c.passive.desc}</span></div>
        </div>
        <div className="kit">
          {c.kit.w.map((id) => <figure key={id}><Gun id={id} /><figcaption>{WEAPONS[id].name}<small>{WEAPONS[id].tag}</small></figcaption></figure>)}
        </div>
        <ul className="traits">{c.traits.map((t) => <li key={t}>{t}</li>)}</ul>
        <div className="actions">{action}</div>
      </section>
    </div>
  );
}

/** The current hero with what he takes along, on the screens where a run begins. */
export function HeroChip({ game, change }: { game: Game; change: () => void }) {
  const c = CLASSES[game.profile.cls];
  const kit = kitOf(game.profile);
  return (
    <div className="plate chip" style={tone(c.color)}>
      <Face who={c.id} />
      <div className="chip-name"><b>{c.name}</b><span>{c.skill.name}</span></div>
      <div className="chip-kit">
        {kit.w.map((id) => <span key={id} title={WEAPONS[id].name}><Gun id={id} /></span>)}
        {kit.s.map((id) => <span key={id} title={SPELLS[id].name}><Art id={id} /></span>)}
      </div>
      <button className="secondary" onClick={change}>Сменить</button>
    </div>
  );
}
