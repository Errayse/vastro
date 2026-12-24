import { useState } from "react";
import { CLASSES } from "@/game/data/classes";
import { RARITY } from "@/game/data/perks";
import { LETTERS } from "@/game/data/story";
import { ELEMENT_COLOR, WEAPONS, type Element } from "@/game/data/weapons";
import type { Game } from "@/game/game";
import type { UiState } from "@/game/store";
import { Icon, Spark } from "./icons";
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
    case "pause":
      return <Pause game={game} s={s} />;
    default: {
      const never: never = s.modal;
      return never;
    }
  }
}

function Cards({ game, s }: { game: Game; s: UiState }) {
  const c = s.cards;
  if (!c) return null;
  return (
    <div className="modal modal-cards">
      <h2>{c.title}</h2>
      {c.style && <p className="lead">Одна карточка на каждый остров. Она меняет то, как ты двигаешься и дерёшься, и берёт за это плату.</p>}
      <div className="cards" key={c.list.map((p) => p.id).join() + c.left}>
        {c.list.map((p, i) => {
          const n = game.build[p.id] ?? 0;
          return (
            <button key={p.id} className={`card card-${c.style ? "style" : p.rarity}`} style={{ "--c": RARITY[p.rarity].color, "--i": i } as React.CSSProperties} onClick={() => game.choose(i)}>
              <span className="card-art"><Icon name={p.icon} /></span>
              <small>{c.style ? "Стиль" : p.cls ? `${RARITY[p.rarity].name}, ${CLASSES[p.cls].name}` : RARITY[p.rarity].name}</small>
              <b>{p.name}</b>
              <span>{p.desc}</span>
              {"price" in p && typeof p.price === "string" && <span className="price">{p.price}</span>}
              <em>{n > 0 ? `Уже есть: ${n} из ${p.max}` : ""}</em>
              <kbd>{i + 1}</kbd>
            </button>
          );
        })}
      </div>
      <div className="actions">
        <button className="secondary" disabled={c.rerolls <= 0} onClick={() => game.reroll()}><kbd>R</kbd> Перебросить, осталось {c.rerolls}</button>
        <button className="secondary" onClick={() => game.resume()}><kbd>Tab</kbd> Позже{c.left > 1 ? `, в очереди ${c.left}` : ""}</button>
      </div>
      <BuildRow s={s} />
    </div>
  );
}

const SEAL_NAME: Record<Element, string> = { none: "", fire: "Печать огня", frost: "Печать льда", shock: "Печать грозы", void: "Печать пустоты", light: "Печать света" };
const SEAL_ICON: Record<Element, string> = { none: "star", fire: "flame", frost: "frost", shock: "bolt", void: "well", light: "sun" };

function Trophies({ game, s }: { game: Game; s: UiState }) {
  const t = s.trophy;
  if (!t) return null;
  const now = game.combat?.weapon.name ?? "";
  return (
    <div className="modal modal-cards">
      <h2>Работа мастера Горна</h2>
      <p className="lead">Оружие с печатью: урон выше на четверть, а выстрелы несут стихию. Займёт место оружия «{now}» до конца рейса.</p>
      <div className="cards">
        {t.list.map((a, i) => {
          const w = WEAPONS[a.id];
          return (
            <button key={a.id} className="card card-epic" style={{ "--c": `#${ELEMENT_COLOR[a.seal].toString(16).padStart(6, "0")}`, "--i": i } as React.CSSProperties} onClick={() => game.choose(i)}>
              <span className="card-art"><Icon name={SEAL_ICON[a.seal]} /></span>
              <small>{SEAL_NAME[a.seal]}</small>
              <b>{w.name}</b>
              <span>{w.desc}</span>
              <em>{w.tag}</em>
              <kbd>{i + 1}</kbd>
            </button>
          );
        })}
      </div>
      <div className="actions">
        <button className="secondary" onClick={() => game.skipArms()}>Оставить своё, взять 60 искр</button>
        <button className="secondary" onClick={() => game.resume()}><kbd>Tab</kbd> Позже</button>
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
      <div className="actions"><button className="primary" onClick={() => game.resume()}><kbd>F</kbd> Убрать в карман</button></div>
      <p className="muted">Найдено писем: {game.profile.letters.length} из {LETTERS.length}. Перечитать можно в меню, раздел «История».</p>
    </div>
  );
}

function BuildRow({ s }: { s: UiState }) {
  if (!s.build.length) return null;
  return (
    <ul className="build" aria-label="Собранные осколки">
      {s.build.map(({ perk, n }) => <li key={perk.id} title={`${perk.name}: ${perk.desc}`} style={{ color: RARITY[perk.rarity].color }}><Icon name={perk.icon} />{n > 1 && <b>{n}</b>}</li>)}
    </ul>
  );
}

function Shop({ game, s }: { game: Game; s: UiState }) {
  const shop = s.shop;
  if (!shop) return null;
  return (
    <div className="modal modal-shop">
      <header><h2>Лавка в вагоне</h2><span className="purse"><Spark />{shop.sparks}</span></header>
      <div className="wares">
        {shop.items.map((it, i) => {
          const poor = shop.sparks < it.price;
          const color = it.perk ? RARITY[it.perk.rarity].color : "#7dffc8";
          return (
            <button key={`${i}${it.perk?.id ?? it.kind}`} className={it.kind === "perk" ? "ware" : "ware ware-small"} disabled={it.sold || poor} style={{ "--c": color } as React.CSSProperties} onClick={() => game.buy(i)}>
              <Icon name={it.perk?.icon ?? (it.kind === "heal" ? "heart" : "clock")} />
              <b>{it.perk?.name ?? (it.kind === "heal" ? "Горячее масло" : "Другой товар")}</b>
              <span>{it.perk?.desc ?? (it.kind === "heal" ? "Полностью восстановить здоровье" : "Обновить осколки на прилавке")}</span>
              <em>{it.sold ? "Куплено" : <><Spark />{it.price}</>}</em>
            </button>
          );
        })}
      </div>
      <BuildRow s={s} />
      <div className="actions">
        <button className="primary" onClick={() => game.depart()}>Отправляемся</button>
        <button className="secondary" onClick={() => game.resume()}>Выйти из вагона</button>
      </div>
    </div>
  );
}

const KEYS: [string, string][] = [
  ["WASD", "Бег"], ["Пробел", "Прыжок, дважды в воздухе"], ["Shift", "Рывок"], ["C", "Подкат"], ["ЛКМ", "Огонь"], ["ПКМ", "Гарпун"],
  ["Q, E", "Заклинания"], ["V", "Способность класса, ещё нажатие колеса мыши"], ["R", "Перезарядка"], ["X, колесо", "Сменить оружие"], ["F", "Действие"], ["Tab", "Выбор осколков"], ["M", "Карта острова"],
];

function Pause({ game, s }: { game: Game; s: UiState }) {
  const [tab, setTab] = useState<"keys" | "settings">("keys");
  const [sure, setSure] = useState(false);
  const co = !!s.lobby?.code;
  return (
    <div className="modal modal-pause">
      <div className="pause-nav">
        <h2>{co ? "Меню" : "Пауза"}</h2>
        {co && <p className="muted">Отряд продолжает бой. Код: {s.lobby?.code}</p>}
        <button className="primary" onClick={() => game.resume()}>Продолжить</button>
        <button className="secondary" onClick={() => setTab(tab === "keys" ? "settings" : "keys")}>{tab === "keys" ? "Настройки" : "Управление"}</button>
        <button className="secondary" onClick={() => (sure ? game.toMenu() : setSure(true))}>{sure ? "Точно сойти? Угли останутся" : "Сойти с рейса"}</button>
        <BuildRow s={s} />
      </div>
      {tab === "keys" ? <dl className="keys">{KEYS.map(([k, v]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{v}</dd></div>)}</dl> : <SettingsPanel game={game} />}
    </div>
  );
}
