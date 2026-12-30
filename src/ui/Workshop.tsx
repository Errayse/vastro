import { useState } from "react";
import { label } from "@/game/data/binds";
import { CLASSES } from "@/game/data/classes";
import { isNative, kitOf, masteryLevel, ownsSpell, ownsWeapon, PLAYER_COLORS } from "@/game/data/meta";
import { movesOf } from "@/game/data/moves";
import { SPELL_IDS, SPELLS, type SpellId } from "@/game/data/spells";
import { ELEMENT_COLOR, SHELF, WEAPONS, type WeaponId } from "@/game/data/weapons";
import type { Game } from "@/game/game";
import { Art, Face, Gun, Lamps, hex, tone } from "./art";
import { Ember } from "./icons";
import { Wardrobe } from "./Camp";
import { Panel } from "./Menu";
import { Tree } from "./Tree";

type Tab = "gear" | "upgrades" | "look";
type Slot = { kind: "w" | "s"; i: 0 | 1 };

export function Workshop({ game, back }: { game: Game; back: () => void }) {
  const [tab, setTab] = useState<Tab>("gear");
  return (
    <Panel title="Мастерская" back={back} side={
      <>
        <div className="seg" role="tablist">
          <button role="tab" aria-selected={tab === "gear"} onClick={() => setTab("gear")}>Снаряжение</button>
          <button role="tab" aria-selected={tab === "upgrades"} onClick={() => setTab("upgrades")}>Дерево</button>
          <button role="tab" aria-selected={tab === "look"} onClick={() => setTab("look")}>Паспорт</button>
        </div>
        <span className="purse" title="Угли"><Ember />{game.profile.embers}</span>
      </>
    }>
      {tab === "gear" && <Gear game={game} />}
      {tab === "upgrades" && <Tree game={game} />}
      {tab === "look" && <Look game={game} />}
    </Panel>
  );
}

/** Puts `id` into the slot; if it is already in the other one, the two trade places. */
function placed<T>(pair: readonly [T, T], i: 0 | 1, id: T): [T, T] {
  const other = pair[1 - i] === id ? pair[i] : pair[1 - i];
  return i === 0 ? [id, other] : [other, id];
}

const dps = (id: WeaponId) => {
  const w = WEAPONS[id];
  return (w.dmg * w.pellets * (w.burst ?? 1) * w.rpm) / 60 / (1 + w.charge);
};
const lamps = (v: number, low: number, high: number) => Math.max(1, Math.min(5, Math.round(1 + (4 * (v - low)) / (high - low))));

function Gear({ game }: { game: Game }) {
  const p = game.profile;
  const kit = kitOf(p);
  const c = CLASSES[p.cls];
  const [slot, setSlot] = useState<Slot>({ kind: "w", i: 0 });
  const [seen, setSeen] = useState<WeaponId | SpellId | null>(null);

  const save = (change: (k: { w: [WeaponId, WeaponId]; s: [SpellId, SpellId] }) => void) => game.updateProfile((q) => {
    const k = kitOf(q);
    const next = { w: [...k.w] as [WeaponId, WeaponId], s: [...k.s] as [SpellId, SpellId] };
    change(next);
    q.kits[q.cls] = next;
  });
  const weapon = (id: WeaponId) => {
    setSeen(id);
    if (!ownsWeapon(p, id)) return;
    game.audio.play("weapon_swap", { vol: 0.6 });
    save((k) => { k.w = placed(k.w, slot.i, id); });
  };
  const spell = (id: SpellId) => {
    setSeen(id);
    if (!ownsSpell(p, id)) return;
    save((k) => { k.s = placed(k.s, slot.i, id); });
  };
  const buy = (cost: number, get: () => void) => {
    if (p.embers < cost) {
      game.audio.play("denied");
      return;
    }
    game.audio.play("buy");
    game.updateProfile((q) => { q.embers -= cost; });
    get();
  };

  const guns = slot.kind === "w";
  const shown = seen && (guns ? seen in WEAPONS : seen in SPELLS) ? seen : guns ? kit.w[slot.i] : kit.s[slot.i];
  const own = SHELF.filter((id) => isNative(p.cls, id));
  const rest = SHELF.filter((id) => !isNative(p.cls, id)).sort((a, b) => Number(ownsWeapon(p, b)) - Number(ownsWeapon(p, a)));
  const tile = (id: WeaponId) => (
    <button key={id} className={`ware-tile ${kit.w.includes(id) ? "on" : ""} ${ownsWeapon(p, id) ? "" : "shut"}`} aria-pressed={kit.w.includes(id)} style={tone(WEAPONS[id].color)} onClick={() => weapon(id)}>
      <Gun id={id} /><b>{WEAPONS[id].name}</b>
      <small>{ownsWeapon(p, id) ? WEAPONS[id].tag : <><Ember />{WEAPONS[id].cost}</>}</small>
    </button>
  );
  return (
    <div className="gear">
      <div className="slots">
        <div className="slots-who" style={tone(c.color)}><Face who={c.id} /><div><b>{c.name}</b><span>Снаряжение у каждого героя своё</span></div></div>
        {([0, 1] as const).map((i) => (
          <button key={`w${i}`} className="slot" aria-pressed={guns && slot.i === i} style={tone(WEAPONS[kit.w[i]].color)} onClick={() => { setSlot({ kind: "w", i }); setSeen(null); }}>
            <Gun id={kit.w[i]} /><span><small>{i ? "Второе оружие" : "Первое оружие"}</small><b>{WEAPONS[kit.w[i]].name}</b></span>
          </button>
        ))}
        {([0, 1] as const).map((i) => (
          <button key={`s${i}`} className="slot slot-spell" aria-pressed={!guns && slot.i === i} style={tone(ELEMENT_COLOR[SPELLS[kit.s[i]].element])} onClick={() => { setSlot({ kind: "s", i }); setSeen(null); }}>
            <Art id={kit.s[i]} /><span><small>Заклинание <kbd>{label(game.profile.settings.keys, i ? "spell2" : "spell1")}</kbd></small><b>{SPELLS[kit.s[i]].name}</b></span>
          </button>
        ))}
      </div>
      <div className="stock">
        <div className="scroll">
          {guns ? (
            <>
              <h3>Родное оружие <span>бьёт на 10% сильнее в руках героя</span></h3>
              <div className="wares-grid">{own.map(tile)}</div>
              <h3>Общий арсенал <span>подходит всем героям</span></h3>
              <div className="wares-grid">{rest.map(tile)}</div>
            </>
          ) : (
            <>
              <h3>Заклинания <span>два на рейс</span></h3>
              <div className="wares-grid">
                {SPELL_IDS.map((id) => (
                  <button key={id} className={`ware-tile ware-spell ${kit.s.includes(id) ? "on" : ""} ${ownsSpell(p, id) ? "" : "shut"}`} aria-pressed={kit.s.includes(id)} style={tone(ELEMENT_COLOR[SPELLS[id].element])} onClick={() => spell(id)}>
                    <Art id={id} /><b>{SPELLS[id].name}</b>
                    <small>{ownsSpell(p, id) ? `Раз в ${String(SPELLS[id].cd).replace(".", ",")} с` : <><Ember />{SPELLS[id].cost}</>}</small>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        {shown in WEAPONS ? <WeaponNote game={game} id={shown as WeaponId} buy={buy} /> : <SpellNote game={game} id={shown as SpellId} buy={buy} />}
      </div>
    </div>
  );
}

type Buy = (cost: number, get: () => void) => void;

function WeaponNote({ game, id, buy }: { game: Game; id: WeaponId; buy: Buy }) {
  const p = game.profile;
  const w = WEAPONS[id];
  const m = masteryLevel(p.mastery[id] ?? 0);
  return (
    <div className="plate note" style={tone(w.color)} key={id}>
      <div><b>{w.name}</b><span>{w.desc}</span>{movesOf(w.id).map((t) => <small key={t}>{t}</small>)}{m > 0 && <small>Мастерство {m}: +{m * 2}% урона</small>}</div>
      <dl className="gauges">
        <div><dt>Урон</dt><dd><Lamps n={lamps(dps(id), 80, 330)} max={5} label="Урон" /></dd></div>
        <div><dt>Дальность</dt><dd><Lamps n={lamps(Math.min(w.range, 120), 10, 120)} max={5} label="Дальность" /></dd></div>
        <div><dt>Магазин</dt><dd>{w.kind === "melee" ? "не нужен" : w.mag}</dd></div>
      </dl>
      {!ownsWeapon(p, id) && <button className="primary" disabled={p.embers < w.cost} onClick={() => buy(w.cost, () => game.updateProfile((q) => { q.weapons.push(id); }))}>Купить <Ember />{w.cost}</button>}
    </div>
  );
}

function SpellNote({ game, id, buy }: { game: Game; id: SpellId; buy: Buy }) {
  const p = game.profile;
  const d = SPELLS[id];
  return (
    <div className="plate note" style={tone(ELEMENT_COLOR[d.element])} key={id}>
      <div><b>{d.name}</b><span>{d.desc}</span></div>
      {!ownsSpell(p, id) && <button className="primary" disabled={p.embers < d.cost} onClick={() => buy(d.cost, () => game.updateProfile((q) => { q.spells.push(id); }))}>Купить <Ember />{d.cost}</button>}
    </div>
  );
}

function Look({ game }: { game: Game }) {
  const p = game.profile;
  return (
    <div className="look">
      <section className="plate door">
        <label htmlFor="nick"><h3>Имя</h3></label>
        <input id="nick" value={p.name} maxLength={16} onChange={(e) => game.updateProfile((q) => { q.name = e.target.value; })} onBlur={() => { if (!p.name.trim()) game.updateProfile((q) => { q.name = "Фонарщик"; }); }} />
        <h3 id="flame">Цвет пламени</h3>
        <div className="swatches" role="radiogroup" aria-labelledby="flame">
          {PLAYER_COLORS.map((c, i) => <button key={c} role="radio" aria-checked={p.color === i} aria-label={`Цвет ${i + 1}`} style={{ background: hex(c) }} onClick={() => game.updateProfile((q) => { q.color = i; })} />)}
        </div>
      </section>
      <section className="look-skins"><Wardrobe game={game} /></section>
      <dl className="stats">
        <div><dt>Рейсы</dt><dd>{p.stats.runs}</dd></div>
        <div><dt>Рассветы</dt><dd>{p.stats.wins}</dd></div>
        <div><dt>Погашено Тиши</dt><dd>{p.stats.kills}</dd></div>
        <div><dt>Хозяев островов</dt><dd>{p.stats.bosses}</dd></div>
      </dl>
    </div>
  );
}
