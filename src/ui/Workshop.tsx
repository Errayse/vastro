import { useState } from "react";
import { masteryLevel, PLAYER_COLORS, UPGRADES } from "@/game/data/meta";
import { SPELL_IDS, SPELLS, type SpellId } from "@/game/data/spells";
import { ELEMENT_COLOR, WEAPON_IDS, WEAPONS, type WeaponId } from "@/game/data/weapons";
import type { Game } from "@/game/game";
import { Ember, Icon } from "./icons";
import { Panel } from "./Menu";

type Tab = "gear" | "upgrades" | "look";
const css = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

export function Workshop({ game, back }: { game: Game; back: () => void }) {
  const [tab, setTab] = useState<Tab>("gear");
  const p = game.profile;
  return (
    <Panel title="Мастерская" back={back}>
      <div className="tabs">
        <div className="seg" role="tablist">
          <button role="tab" aria-selected={tab === "gear"} onClick={() => setTab("gear")}>Снаряжение</button>
          <button role="tab" aria-selected={tab === "upgrades"} onClick={() => setTab("upgrades")}>Прокачка</button>
          <button role="tab" aria-selected={tab === "look"} onClick={() => setTab("look")}>Фонарщик</button>
        </div>
        <span className="purse"><Ember />{p.embers}</span>
      </div>
      {tab === "gear" && <Gear game={game} />}
      {tab === "upgrades" && <Upgrades game={game} />}
      {tab === "look" && <Look game={game} />}
    </Panel>
  );
}

/** Puts `id` into the slot after the last equipped one, so repeated clicks cycle the pair. */
function equip<T>(pair: [T, T], id: T): [T, T] {
  return pair.includes(id) ? [pair[1], pair[0]] : [id, pair[0]];
}

function Gear({ game }: { game: Game }) {
  const p = game.profile;
  const weapon = (id: WeaponId) => {
    if (p.weapons.includes(id)) game.updateProfile((q) => { q.loadout.w = equip(q.loadout.w, id); });
    else if (p.embers >= WEAPONS[id].cost) {
      game.audio.play("buy");
      game.updateProfile((q) => { q.embers -= WEAPONS[id].cost; q.weapons.push(id); q.loadout.w = equip(q.loadout.w, id); });
    } else game.audio.play("denied");
  };
  const spell = (id: SpellId) => {
    if (p.spells.includes(id)) game.updateProfile((q) => { q.loadout.s = equip(q.loadout.s, id); });
    else if (p.embers >= SPELLS[id].cost) {
      game.audio.play("buy");
      game.updateProfile((q) => { q.embers -= SPELLS[id].cost; q.spells.push(id); q.loadout.s = equip(q.loadout.s, id); });
    } else game.audio.play("denied");
  };
  return (
    <div className="scroll">
      <h3>Оружие, две штуки</h3>
      <ul className="gear">
        {WEAPON_IDS.map((id) => {
          const w = WEAPONS[id];
          const own = p.weapons.includes(id);
          const slot = p.loadout.w.indexOf(id);
          const m = masteryLevel(p.mastery[id] ?? 0);
          return (
            <li key={id}>
              <button className={slot >= 0 ? "on" : ""} aria-pressed={slot >= 0} onClick={() => weapon(id)}>
                <b style={{ color: css(w.color) }}>{w.name}</b>
                <small>{w.tag}</small>
                <span>{w.desc}</span>
                <em>{slot >= 0 ? `В руках, ${slot + 1}` : own ? "Взять" : <><Ember />{w.cost}</>}{own && m > 0 && <i>Мастерство {m}, +{m * 2}% урона</i>}</em>
              </button>
            </li>
          );
        })}
      </ul>
      <h3>Заклинания, два на рейс</h3>
      <ul className="gear">
        {SPELL_IDS.map((id) => {
          const d = SPELLS[id];
          const own = p.spells.includes(id);
          const slot = p.loadout.s.indexOf(id);
          return (
            <li key={id}>
              <button className={slot >= 0 ? "on" : ""} aria-pressed={slot >= 0} onClick={() => spell(id)}>
                <b style={{ color: css(ELEMENT_COLOR[d.element]) }}><Icon name={d.glyph} />{d.name}</b>
                <span>{d.desc}</span>
                <em>{slot >= 0 ? `На клавише ${slot === 0 ? "Q" : "E"}` : own ? "Взять" : <><Ember />{d.cost}</>}<i>{String(d.cd).replace(".", ",")} с</i></em>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Upgrades({ game }: { game: Game }) {
  const p = game.profile;
  return (
    <ul className="ups scroll">
      {UPGRADES.map((u) => {
        const l = p.upgrades[u.id] ?? 0;
        const full = l >= u.max;
        const cost = u.cost(l);
        return (
          <li key={u.id}>
            <div>
              <b>{u.name}</b>
              <span>{u.desc}</span>
              <span className="lv" aria-label={`Уровень ${l} из ${u.max}`}>{Array.from({ length: u.max }, (_, i) => <i key={i} className={i < l ? "on" : ""} />)}</span>
            </div>
            <span className="val">{l > 0 || u.id === "reroll" || u.id === "spare" ? u.value(l) : ""}</span>
            <button className="secondary" disabled={full || p.embers < cost} onClick={() => { game.audio.play("buy"); game.updateProfile((q) => { q.embers -= cost; q.upgrades[u.id] = l + 1; }); }}>
              {full ? "Готово" : <><Ember />{cost}</>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Look({ game }: { game: Game }) {
  const p = game.profile;
  return (
    <div className="look">
      <label htmlFor="nick">Имя</label>
      <input id="nick" value={p.name} maxLength={16} onChange={(e) => game.updateProfile((q) => { q.name = e.target.value; })} onBlur={() => { if (!p.name.trim()) game.updateProfile((q) => { q.name = "Фонарщик"; }); }} />
      <span id="flame">Цвет пламени</span>
      <div className="swatches" role="radiogroup" aria-labelledby="flame">
        {PLAYER_COLORS.map((c, i) => <button key={c} role="radio" aria-checked={p.color === i} aria-label={`Цвет ${i + 1}`} style={{ background: css(c) }} onClick={() => game.updateProfile((q) => { q.color = i; })} />)}
      </div>
      <dl className="stats">
        <div><dt>Рейсы</dt><dd>{p.stats.runs}</dd></div>
        <div><dt>Рассветы</dt><dd>{p.stats.wins}</dd></div>
        <div><dt>Погашено Тиши</dt><dd>{p.stats.kills}</dd></div>
        <div><dt>Хозяев островов</dt><dd>{p.stats.bosses}</dd></div>
      </dl>
    </div>
  );
}
