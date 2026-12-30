import { useState } from "react";
import { label } from "@/game/data/binds";
import { CLASS_IDS, CLASSES, type ClassId } from "@/game/data/classes";
import { kitOf } from "@/game/data/meta";
import { SPELLS } from "@/game/data/spells";
import { WEAPONS } from "@/game/data/weapons";
import type { Game } from "@/game/game";
import { picture } from "@/lib/files";
import { Art, Face, Gun, Lamps, tone } from "./art";

const GAUGES = ["Здоровье", "Скорость", "Оружие", "Заклинания"] as const;

function pick(game: Game, id: ClassId) {
  if (game.profile.cls === id) return;
  game.audio.play("style_pick", { vol: 0.6 });
  game.updateProfile((p) => { p.cls = id; });
  game.voice.greet();
}

/** One hero at a time, large; the four portraits below switch between them. Numbers and gear open on request. */
export function HeroPicker({ game, action }: { game: Game; action: React.ReactNode }) {
  const [more, setMore] = useState(false);
  const c = CLASSES[game.profile.cls];
  return (
    <div className="hero" style={tone(c.color)}>
      <div className="hero-figure"><img key={c.id} src={picture(`class_${c.id}.webp`)} alt="" draggable={false} /></div>
      <section className="hero-about" aria-label={c.name}>
        <div><span>{c.tag}</span><h2>{c.name}</h2><p className="hero-lead">{c.desc}</p></div>
        <div className="knack">
          <Art id={c.id} />
          <div><b>{c.skill.name}<kbd>{label(game.profile.settings.keys, "skill")}</kbd></b><span>{c.skill.desc}. Раз в {c.skill.cd} с</span></div>
        </div>
        <div className="knack">
          <Art id={c.trick.art} />
          <div><b>{c.trick.name}<kbd>{label(game.profile.settings.keys, "trick")}</kbd></b><span>{c.trick.desc}{c.trick.cd ? `. Раз в ${c.trick.cd} с` : ""}</span></div>
        </div>
        {more && (
          <div className="hero-more">
            <div className="knack">
              <Art id={`pass_${c.id}`} />
              <div><b>{c.passive.name}</b><span>{c.passive.desc}</span></div>
            </div>
            <div className="kit">
              {c.kit.w.map((id) => <figure key={id}><Gun id={id} /><figcaption>{WEAPONS[id].name}<small>{WEAPONS[id].tag}</small></figcaption></figure>)}
            </div>
            <dl className="gauges">
              {GAUGES.map((name, i) => <div key={name}><dt>{name}</dt><dd><Lamps n={c.gauge[i]} max={5} label={name} /></dd></div>)}
            </dl>
            <ul className="traits">{c.traits.map((t) => <li key={t}>{t}</li>)}</ul>
          </div>
        )}
        <button className="link" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Свернуть" : "Подробнее о герое"}</button>
        <div className="actions">{action}</div>
      </section>
      <div className="hero-row" role="radiogroup" aria-label="Герой">
        {CLASS_IDS.map((id) => <button key={id} role="radio" aria-checked={id === c.id} onClick={() => pick(game, id)}><Face who={id} />{CLASSES[id].name}</button>)}
      </div>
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
