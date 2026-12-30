import { useState } from "react";
import { label } from "@/game/data/binds";
import { CLASSES } from "@/game/data/classes";
import { CHARM_SLOTS, CHARMS, FIT_NAMES, FITS, finishFor, gunDef, ownsSkin, skinFor, SKINS, slotsOf, TEMPER_COST, TEMPER_DMG, TEMPER_MAX, type FitDef, type GunGear, type SkinDef } from "@/game/data/gear";
import { isNative, ownsWeapon, type Profile } from "@/game/data/meta";
import { movesOf } from "@/game/data/moves";
import { SHELF, WEAPONS, type WeaponId } from "@/game/data/weapons";
import type { Game } from "@/game/game";
import type { UiState } from "@/game/store";
import { Art, Face, Gun, Lamps, tone } from "./art";
import { Ember, Part } from "./icons";
import { Tree } from "./Tree";

export function CampMenu({ game, s }: { game: Game; s: UiState }) {
  switch (s.camp) {
    case "bench":
      return <Bench game={game} />;
    case "rack":
      return <Rack game={game} />;
    case "mirror":
      return <Mirror game={game} />;
    default: {
      const never: never = s.camp;
      return never;
    }
  }
}

/** Pays and saves in one step; says no when there is not enough. */
function pay(game: Game, purse: "embers" | "parts", cost: number, sound: string, get: (p: Profile) => void) {
  if (game.profile[purse] < cost) {
    game.audio.play("denied");
    return;
  }
  game.audio.play(sound);
  game.updateProfile((p) => {
    p[purse] -= cost;
    get(p);
  });
}

function Side({ game, title, lead, wide, purses, children }: { game: Game; title: string; lead: string; wide?: boolean; purses: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className={`modal modal-side ${wide ? "modal-wide" : ""}`}>
      <header><div><h2>{title}</h2><p>{lead}</p></div><div className="purses">{purses}</div></header>
      {children}
      <div className="actions"><button className="primary" onClick={() => game.resume()}><kbd>{label(game.profile.settings.keys, "use")}</kbd> Готово</button></div>
    </div>
  );
}
const Parts = ({ n }: { n: number }) => <span className="purse" title="Детали"><Part />{n}</span>;
const Embers = ({ n }: { n: number }) => <span className="purse" title="Угли"><Ember />{n}</span>;

// ---------------------------------------------------------------- the bench

function Bench({ game }: { game: Game }) {
  const [tab, setTab] = useState<"gun" | "charms" | "tree">("gun");
  const p = game.profile;
  return (
    <Side
      game={game} title="Верстак Горна" wide={tab === "tree"} purses={<><Parts n={p.parts} /><Embers n={p.embers} /></>}
      lead="Инструмент лежит так, как он его оставил. Детали приносят маяки, хозяева островов, поручения и разговоры у костра."
    >
      <div className="seg" role="tablist">
        <button role="tab" aria-selected={tab === "gun"} onClick={() => setTab("gun")}>Оружие</button>
        <button role="tab" aria-selected={tab === "charms"} onClick={() => setTab("charms")}>Обереги</button>
        <button role="tab" aria-selected={tab === "tree"} onClick={() => setTab("tree")}>Дерево</button>
      </div>
      {tab === "gun" && <GunBench game={game} />}
      {tab === "charms" && <Charms game={game} />}
      {tab === "tree" && <Tree game={game} />}
    </Side>
  );
}

const number = (v: number, digits = 0) => v.toFixed(digits).replace(".", ",");

function Gauge({ name, now, bare, digits = 0, less = false, unit = "" }: { name: string; now: number; bare: number; digits?: number; less?: boolean; unit?: string }) {
  const d = now - bare;
  const same = Math.abs(d) < 0.5 / 10 ** digits;
  return <div><dt>{name}</dt><dd>{number(now, digits)}{unit}{!same && <small className={d > 0 === less ? "worse" : "better"}>{d > 0 ? "+" : "−"}{number(Math.abs(d), digits)}</small>}</dd></div>;
}

function GunBench({ game }: { game: Game }) {
  const p = game.profile;
  const { combat } = game;
  if (!combat) return null;
  const { id } = combat.slots[combat.cur];
  const gear: GunGear = p.gear[id] ?? { lvl: 0, fit: {} };
  const now = gunDef(id, gear);
  const bare = gunDef(id);
  const perSecond = (d: typeof now) => (d.dmg * d.pellets * (d.burst ?? 1) * d.rpm) / 60 / (1 + d.charge);
  const change = (f: (g: GunGear) => void) => (q: Profile) => {
    const next: GunGear = { lvl: gear.lvl, fit: { ...gear.fit } };
    f(next);
    q.gear[id] = next;
  };
  const pick = (f: FitDef) => {
    if (gear.fit[f.slot] === f.id) {
      game.audio.play("reload_start");
      game.updateProfile(change((g) => { delete g.fit[f.slot]; }));
    } else if (p.fits.includes(f.id)) {
      game.audio.play("reload_end");
      game.updateProfile(change((g) => { g.fit[f.slot] = f.id; }));
    } else pay(game, "parts", f.cost, "buy", (q) => {
      q.fits.push(f.id);
      change((g) => { g.fit[f.slot] = f.id; })(q);
    });
  };
  const cost = TEMPER_COST[gear.lvl];
  return (
    <div className="scroll bench">
      <div className="bench-hands">
        {combat.slots.map((s, i) => (
          <button key={s.id} className="slot" aria-pressed={combat.cur === i} style={tone(WEAPONS[s.id].color)} onClick={() => game.handTo(i === 0 ? 0 : 1)}>
            <Gun id={s.id} /><span><small>В руках</small><b>{WEAPONS[s.id].name}</b></span>
          </button>
        ))}
      </div>
      <div className="plate temper" style={tone(WEAPONS[id].color)}>
        <dl className="gauges">
          <Gauge name="Урон в секунду" now={perSecond(now)} bare={perSecond(bare)} />
          {now.kind !== "melee" && (
            <>
              <Gauge name="Магазин" now={now.mag} bare={bare.mag} />
              <Gauge name="Перезарядка" now={now.reload} bare={bare.reload} digits={2} less unit=" с" />
            </>
          )}
          <Gauge name="Дальность" now={now.range} bare={bare.range} unit=" м" />
          <Gauge name="Крит" now={now.crit * 100} bare={bare.crit * 100} unit="%" />
        </dl>
        <div>
          <b>Закалка <Lamps n={gear.lvl} max={TEMPER_MAX} label="Закалка" /></b>
          <span>Каждая ступень: +{TEMPER_DMG * 100}% урона этому оружию</span>
          <button className="primary" disabled={cost === undefined || p.parts < cost} onClick={() => pay(game, "parts", cost, "tree_buy", change((g) => { g.lvl++; }))}>{cost === undefined ? "Закалено" : <>Закалить <Part />{cost}</>}</button>
        </div>
      </div>
      {slotsOf(id).map((slot) => (
        <section key={slot}>
          <h3>{FIT_NAMES[slot]}</h3>
          <div className="fits">
            {FITS.filter((f) => f.slot === slot).map((f) => {
              const on = gear.fit[slot] === f.id;
              const own = p.fits.includes(f.id);
              return (
                <button key={f.id} className={`fit ${on ? "on" : ""} ${own ? "" : "shut"}`} aria-pressed={on} disabled={!own && p.parts < f.cost} style={tone(f.color)} onClick={() => pick(f)}>
                  <Art id={f.art} /><b>{f.name}</b><span>{f.plus}</span><small>{f.minus}</small>
                  <em>{on ? "Стоит" : own ? "Поставить" : <><Part />{f.cost}</>}</em>
                </button>
              );
            })}
          </div>
        </section>
      ))}
      <p className="muted">Купленный обвес подходит ко всему оружию и остаётся навсегда.</p>
    </div>
  );
}

function Charms({ game }: { game: Game }) {
  const p = game.profile;
  return (
    <div className="scroll bench">
      <p className="lead">Мелочи, которые греют карман. Надеть можно {CHARM_SLOTS}, действуют на любого героя.</p>
      <div className="fits">
        {CHARMS.map((c) => {
          const own = p.charms.includes(c.id);
          const on = p.worn.includes(c.id);
          const wear = (q: Profile) => { q.worn = [...q.worn, c.id].slice(-CHARM_SLOTS); };
          const click = () => {
            if (on) game.updateProfile((q) => { q.worn = q.worn.filter((w) => w !== c.id); });
            else if (own) game.updateProfile(wear);
            else pay(game, "parts", c.cost, "buy", (q) => {
              q.charms.push(c.id);
              if (q.worn.length < CHARM_SLOTS) wear(q);
            });
          };
          return (
            <button key={c.id} className={`fit ${on ? "on" : ""} ${own ? "" : "shut"}`} aria-pressed={on} disabled={!own && p.parts < c.cost} style={tone("#ffd98a")} onClick={click}>
              <Art id={c.art} /><b>{c.name}</b><span>{c.desc}</span>
              <em>{on ? "Надето" : own ? "Надеть" : <><Part />{c.cost}</>}</em>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the rack

function Rack({ game }: { game: Game }) {
  const p = game.profile;
  const { combat } = game;
  const [seen, setSeen] = useState<WeaponId | null>(null);
  if (!combat) return null;
  const id = seen ?? combat.slots[combat.cur].id;
  const held = combat.slots.map((s) => s.id);
  const w = WEAPONS[id];
  const list = [...SHELF].sort((a, b) => Number(isNative(p.cls, b)) - Number(isNative(p.cls, a)) || Number(ownsWeapon(p, b)) - Number(ownsWeapon(p, a)));
  return (
    <Side game={game} title="Оружейная стойка" lead="Чужое оружие можно взять на пробу и сходить с ним в тир. Перед отправлением оно вернётся на место." purses={<Embers n={p.embers} />}>
      <div className="bench-hands">
        {combat.slots.map((s, i) => (
          <button key={s.id} className="slot" aria-pressed={combat.cur === i} style={tone(WEAPONS[s.id].color)} onClick={() => { game.handTo(i === 0 ? 0 : 1); setSeen(null); }}>
            <Gun id={s.id} /><span><small>{i ? "Второе" : "Первое"}</small><b>{WEAPONS[s.id].name}</b></span>
          </button>
        ))}
      </div>
      <div className="scroll">
        <div className="wares-grid">
          {list.map((g) => {
            const own = ownsWeapon(p, g);
            return (
              <button key={g} className={`ware-tile ${held.includes(g) ? "on" : ""} ${own ? "" : "shut"}`} aria-pressed={held.includes(g)} style={tone(WEAPONS[g].color)} onClick={() => { setSeen(g); game.take(g); }}>
                <Gun id={g} /><b>{WEAPONS[g].name}</b><small>{own ? WEAPONS[g].tag : "На пробу"}</small>
              </button>
            );
          })}
        </div>
      </div>
      <div className="plate note" style={tone(w.color)}>
        <div><b>{w.name}</b><span>{w.desc}</span>{movesOf(id).map((t) => <small key={t}>{t}</small>)}</div>
        {!ownsWeapon(p, id) && <button className="primary" disabled={p.embers < w.cost} onClick={() => pay(game, "embers", w.cost, "buy", (q) => { q.weapons.push(id); })}>Оставить себе <Ember />{w.cost}</button>}
      </div>
    </Side>
  );
}

// ---------------------------------------------------------------- the mirror

function Mirror({ game }: { game: Game }) {
  const p = game.profile;
  return (
    <Side game={game} title="Зеркало" lead="Облик видят все в отряде. На бой он не влияет." purses={<Embers n={p.embers} />}>
      <div className="scroll bench"><Wardrobe game={game} weapon={game.combat?.weapon.id} /></div>
    </Side>
  );
}

const swatch = (s: SkinDef) => {
  const c = (s.tones ?? [0x2b3863, 0xc79a5b, 0xf4ecde]).map((t) => `#${t.toString(16).padStart(6, "0")}`);
  return { background: `linear-gradient(125deg, ${c[0]} 32%, ${c[1]} 33% 66%, ${c[2]} 67%)` };
};

/** Skins of the hero, and of a weapon when there is one to show. */
export function Wardrobe({ game, weapon }: { game: Game; weapon?: WeaponId }) {
  const p = game.profile;
  const row = (now: string, set: (q: Profile, s: SkinDef) => void) => (
    <div className="skins">
      {SKINS.map((s) => {
        const own = ownsSkin(p, s.id);
        const click = () => {
          if (own) {
            game.audio.play("weapon_swap", { vol: 0.5 });
            game.updateProfile((q) => set(q, s));
          } else if (!s.need) pay(game, "embers", s.cost, "buy", (q) => {
            q.skins.push(s.id);
            set(q, s);
          });
        };
        return (
          <button key={s.id} className={`skin ${own ? "" : "shut"}`} aria-pressed={now === s.id} disabled={!own && (!!s.need || p.embers < s.cost)} onClick={click}>
            <i style={swatch(s)} /><b>{s.name}</b><span>{own || !s.need ? s.desc : s.need}</span>
            {!own && !s.need && <em><Ember />{s.cost}</em>}
          </button>
        );
      })}
    </div>
  );
  return (
    <>
      <h3 className="skins-who"><Face who={p.cls} />{CLASSES[p.cls].name}</h3>
      {row(skinFor(p), (q, s) => { q.skin[q.cls] = s.id; })}
      {weapon && <h3 className="skins-who"><Gun id={weapon} />{WEAPONS[weapon].name}</h3>}
      {weapon && row(finishFor(p, weapon), (q, s) => { q.finish[weapon] = s.id; })}
    </>
  );
}
