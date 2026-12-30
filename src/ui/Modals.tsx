import { useState } from "react";
import { BATTLE_BINDS, BINDS, label, standsFor, walkKeys } from "@/game/data/binds";
import { boonOf, TIER } from "@/game/data/boons";
import { CLASSES } from "@/game/data/classes";
import { ELEMENT_NAMES, lengthOf, PATHS, pathOf, RARITY, stepsOf, type PerkDef } from "@/game/data/perks";
import { LETTERS } from "@/game/data/story";
import { ELEMENT_COLOR, WEAPONS, type Element } from "@/game/data/weapons";
import type { Game } from "@/game/game";
import type { UiState } from "@/game/store";
import { Art, Face, Gun, Lamps, tone } from "./art";
import { Spark } from "./icons";
import { BotSheet, FontSheet } from "./Abyss";
import { CampMenu } from "./Camp";
import { Kick } from "./Kick";
import { SettingsPanel } from "./Settings";

export function Modals({ game, s }: { game: Game; s: UiState }) {
  switch (s.modal) {
    case "none":
      return null;
    case "perks":
      return <Cards game={game} s={s} />;
    case "trophy":
      return <Trophies game={game} s={s} />;
    case "letter":
      return <LetterSheet game={game} s={s} />;
    case "shop":
      return <Shop game={game} s={s} />;
    case "camp":
      return <CampMenu game={game} s={s} />;
    case "bot":
      return <BotSheet game={game} />;
    case "font":
      return <FontSheet game={game} s={s} />;
    case "pause":
      return <Pause game={game} s={s} />;
    default: {
      const never: never = s.modal;
      return never;
    }
  }
}

const wayOf = (p: PerkDef) => (p.path ? `${ELEMENT_NAMES[PATHS[p.path].element]} · ${PATHS[p.path].name}` : "");

/** Where the hero stands on the way of an element, and what is closed because of it. */
function WayLine({ game }: { game: Game }) {
  const id = pathOf(game.build);
  if (!id) return <>Выбери стихию. Остальные закроются, пока не пройдёшь её путь до конца</>;
  const { name, element, line } = PATHS[id];
  return <><b className="card-way" style={tone(ELEMENT_COLOR[element])}>{ELEMENT_NAMES[element]} · {name}, {stepsOf(game.build, id)} из {lengthOf(id)}</b> {line}</>;
}

function Cards({ game, s }: { game: Game; s: UiState }) {
  const c = s.cards;
  if (!c) return null;
  return (
    <div className="modal modal-cards">
      <header className="cards-head"><h2>{c.title}</h2>{!c.style && <p>{c.tier ? TIER[c.tier].lead : <WayLine game={game} />}</p>}</header>
      {c.style && <p className="lead">Одна карточка на каждый остров. Она меняет то, как ты двигаешься и дерёшься, и берёт за это плату.</p>}
      <div className="cards" key={c.list.map((p) => p.id).join() + c.left}>
        {c.list.map((p, i) => {
          const n = game.build[p.id] ?? 0;
          return (
            <div key={p.id} className={`deal deal-${c.style ? "style" : c.tier ?? p.rarity}`} style={tone(c.style ? "#ffb45c" : c.tier ? TIER[c.tier].color : RARITY[p.rarity].color, { "--i": i })}><button className={`card card-${c.style ? "style" : c.tier ?? p.rarity}`} onClick={() => game.choose(i)}>
              <span className="card-art"><Art id={p.art ?? p.id} /></span>
              {p.cls && <Face who={p.cls} />}
              <span className="card-rank">{c.style ? "Стиль боя" : c.tier ? TIER[c.tier].name : RARITY[p.rarity].name}</span>
              {p.path && <small className="card-way" style={tone(ELEMENT_COLOR[PATHS[p.path].element])}>{wayOf(p)}</small>}
              <b>{p.name}</b>
              <span className="card-text">{p.desc}</span>
              {"price" in p && typeof p.price === "string" && <span className="card-price"><small>Плата</small>{p.price}</span>}
              {!c.style && !c.tier && <span className="card-foot">{p.max > 1 && <Lamps n={n + 1} max={p.max} label="Ступень" />}{n > 0 ? `Ступень ${n + 1} из ${p.max}` : p.cls ? `Только ${CLASSES[p.cls].name}` : "Новый осколок"}</span>}
              <kbd className="card-key">{i + 1}</kbd>
            </button></div>
          );
        })}
      </div>
      <div className="actions">
        <button className="secondary" disabled={c.rerolls <= 0} onClick={() => game.reroll()}><kbd>{label(game.profile.settings.keys, "reload")}</kbd> Перебросить, осталось {c.rerolls}</button>
        {c.tier && <button className="secondary" onClick={() => game.skipBoon()}>Отказаться, взять 40 искр</button>}
        <button className="secondary" onClick={() => game.resume()}><kbd>{label(game.profile.settings.keys, "perks")}</kbd> Позже{c.left > 1 ? `, в очереди ${c.left}` : ""}</button>
      </div>
      <BuildRow s={s} />
    </div>
  );
}

const SEAL_NAME: Record<Element, string> = { none: "", fire: "Печать огня", frost: "Печать льда", shock: "Печать грозы", void: "Печать пустоты", light: "Печать света" };

function Trophies({ game, s }: { game: Game; s: UiState }) {
  const t = s.trophy;
  if (!t) return null;
  const now = game.combat?.weapon.name ?? "";
  const deep = t.list.some((a) => WEAPONS[a.id].deep);
  return (
    <div className="modal modal-cards">
      <h2>{deep ? "Оружие бездны" : "Работа мастера Горна"}</h2>
      <p className="lead">{deep ? <>Его никто не делал. Бьёт сильнее всего, что есть наверху, и берёт за это своё. Займёт место оружия «{now}» до конца рейса.</> : <>Оружие с печатью: урон выше на четверть, а выстрелы несут стихию. Займёт место оружия «{now}» до конца рейса.</>}</p>
      <div className="cards">
        {t.list.map((a, i) => {
          const w = WEAPONS[a.id];
          return (
            <button key={a.id} className="card card-arms" style={tone(ELEMENT_COLOR[a.seal], { "--i": i })} onClick={() => game.choose(i)}>
              <span className="card-art"><Gun id={a.id} /></span>
              <Art id={`seal_${a.seal}`} className="face" />
              <span className="card-rank">{SEAL_NAME[a.seal]}</span>
              <b>{w.name}</b>
              <span className="card-text">{w.desc}</span>
              <span className="card-foot">{w.tag}</span>
              <kbd className="card-key">{i + 1}</kbd>
            </button>
          );
        })}
      </div>
      <div className="actions">
        <button className="secondary" onClick={() => game.skipArms()}>Оставить своё, взять 60 искр</button>
        <button className="secondary" onClick={() => game.resume()}><kbd>{label(game.profile.settings.keys, "perks")}</kbd> Позже</button>
      </div>
    </div>
  );
}

function LetterSheet({ game, s }: { game: Game; s: UiState }) {
  const l = s.letter;
  if (!l) return null;
  return (
    <div className="modal modal-letter">
      <article className="letter"><h2>{l.title}</h2><p>{l.text}</p></article>
      <div className="actions"><button className="primary" onClick={() => game.resume()}><kbd>{label(game.profile.settings.keys, "use")}</kbd> Убрать в карман</button></div>
      {LETTERS.includes(l) && <p className="muted">Найдено писем: {game.profile.letters.length} из {LETTERS.length}. Перечитать можно в меню, раздел «История».</p>}
    </div>
  );
}

export function BuildRow({ s }: { s: UiState }) {
  if (!s.build.length) return null;
  return (
    <ul className="build" aria-label="Собранные осколки">
      {s.build.map(({ perk, n }) => <li key={perk.id} title={`${perk.name}: ${perk.desc}`} style={tone(boonOf(perk.id) ? TIER[boonOf(perk.id)?.tier ?? "divine"].color : RARITY[perk.rarity].color)}><Art id={perk.art ?? perk.id} />{n > 1 && <b>{n}</b>}</li>)}
    </ul>
  );
}

function Shop({ game, s }: { game: Game; s: UiState }) {
  const shop = s.shop;
  if (!shop) return null;
  const camp = game.world.camp !== null;
  return (
    <div className="modal modal-shop">
      {camp ? <header><Face who="vera" /><div><h2>Лавка в вагоне</h2><p>Вера держит дверь, пока ты выбираешь.</p></div><span className="purse"><Spark />{shop.sparks}</span></header>
        : <header><Art id="embers" className="face" /><div><h2>Привал</h2><p>Кто-то оставил костёр, котелок и мешок с товаром. Записка просит платить честно.</p></div><span className="purse"><Spark />{shop.sparks}</span></header>}
      <div className="wares">
        {shop.items.map((it, i) => {
          const poor = shop.sparks < it.price;
          const color = it.perk ? RARITY[it.perk.rarity].color : "#7dffc8";
          return (
            <button key={`${i}${it.perk?.id ?? it.kind}`} className={it.kind === "perk" ? "ware" : "ware ware-small"} disabled={it.sold || poor} style={tone(color)} onClick={() => game.buy(i)}>
              <Art id={it.perk ? it.perk.art ?? it.perk.id : it.kind === "spare" ? "wick" : "swap"} />
              {it.perk?.path && <small className="card-way" style={tone(ELEMENT_COLOR[PATHS[it.perk.path].element])}>{wayOf(it.perk)}</small>}
              <b>{it.perk?.name ?? (it.kind === "spare" ? "Запасной фитиль" : "Другой товар")}</b>
              <span>{it.perk?.desc ?? (it.kind === "spare" ? "Ещё одно возвращение в этом рейсе" : "Обновить осколки на прилавке")}</span>
              <em>{it.sold ? "Куплено" : <><Spark />{it.price}</>}</em>
            </button>
          );
        })}
      </div>
      <BuildRow s={s} />
      <div className="actions">
        {camp && <button className="primary" onClick={() => game.depart()}>Отправляемся</button>}
        <button className={camp ? "secondary" : "primary"} onClick={() => game.resume()}>{camp ? "Остаться в лагере" : "Встать от костра"}</button>
      </div>
    </div>
  );
}

/** The usual keys in the order a new player needs them; changing them is one tab away. */
function Keys({ game }: { game: Game }) {
  const l = game.profile.settings.keys;
  const rows: [string, string][] = [[walkKeys(l), "Бег"], ...BINDS.slice(4).filter((b) => !BATTLE_BINDS.includes(b.id)).map((b): [string, string] => [label(l, b.id), b.name]), ...(standsFor(l, "Mouse1") === "Mouse1" ? [["СКМ", "Тоже способность героя"] as [string, string]] : []), ["Колесо", "Сменить оружие"]];
  return <dl className="plate keys">{rows.map(([k, v]) => <div key={v + k}><dt><kbd>{k}</kbd></dt><dd>{v}</dd></div>)}</dl>;
}

function Pause({ game, s }: { game: Game; s: UiState }) {
  const [tab, setTab] = useState<"keys" | "settings">("keys");
  const [sure, setSure] = useState(false);
  const co = !!s.lobby?.code;
  const mates = s.lobby?.isHost ? s.lobby.players.filter((p) => p.slot !== s.lobby?.mySlot) : [];
  return (
    <div className="modal modal-pause">
      <div className="plate pause-nav">
        <h2>{co ? "Меню" : "Пауза"}</h2>
        {co && <p className="muted">Отряд продолжает бой. Код: {s.lobby?.code}</p>}
        <button className="primary" onClick={() => game.resume()}>Продолжить</button>
        <button className="secondary" onClick={() => setTab(tab === "keys" ? "settings" : "keys")}>{tab === "keys" ? "Настройки" : "Список клавиш"}</button>
        <button className="secondary" onClick={() => (sure ? game.toMenu() : setSure(true))}>{sure ? "Точно сойти? Угли останутся" : "Сойти с рейса"}</button>
        {mates.length > 0 && <ul className="mates" aria-label="Отряд">{mates.map((p) => <li key={p.slot}><b>{p.name}</b><Kick game={game} slot={p.slot} name={p.name} /></li>)}</ul>}
        <BuildRow s={s} />
      </div>
      {tab === "keys" ? <Keys game={game} /> : <div className="plate"><SettingsPanel game={game} /></div>}
    </div>
  );
}
