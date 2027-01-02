import { useEffect, useRef, useState } from "react";
import { formatTime } from "@/game/core/util";
import { DAWNS, RIVETS, RIVETS_PER_DAWN } from "@/game/data/story";
import { DIFFICULTIES, levelFromXp, ownsWeapon, PLAYER_COLORS } from "@/game/data/meta";
import type { Game } from "@/game/game";
import type { UiState } from "@/game/store";
import { ELEMENT_COLOR, SHELF, WEAPONS, type Element } from "@/game/data/weapons";
import { BuildRow } from "./Modals";
import { Speech } from "./Hud";
import { Face, Gun, hex, tone } from "./art";
import { deepPoints, lightForPoint } from "@/game/data/abyss";
import { Ember, Icon, Part } from "./icons";

/** True once the talk is over, or when nobody began to speak. */
function useSaid(speaking: boolean) {
  const [said, setSaid] = useState(false);
  const began = useRef(false);
  useEffect(() => {
    if (speaking) {
      began.current = true;
      return;
    }
    const t = setTimeout(() => setSaid(true), began.current ? 2000 : 8000);
    return () => clearTimeout(t);
  }, [speaking]);
  return said;
}

/** What is not a weapon is told by its element: spells, abilities, shards. */
const OTHER: Record<Element, string> = { none: "Взрывы и приёмы", fire: "Огонь", frost: "Лёд", shock: "Гроза", void: "Пустота", light: "Свет" };
const ROWS = 5;

function Report({ game, s, e }: { game: Game; s: UiState; e: NonNullable<UiState["end"]> }) {
  const p = game.profile;
  const total = e.dealt.reduce((n, d) => n + d.dmg, 0);
  const most = e.dealt[0]?.dmg ?? 1;
  const next = SHELF.filter((id) => !ownsWeapon(p, id)).sort((a, b) => WEAPONS[a].cost - WEAPONS[b].cost)[0];
  if (!total && !s.build.length) return null;
  return (
    <aside className="plate report">
      {total > 0 && (
        <>
          <h3>Урон за рейс <b>{total.toLocaleString("ru-RU")}</b></h3>
          <ul className="dealt">
            {e.dealt.slice(0, ROWS).map(({ by, dmg }) => {
              const w = by in WEAPONS ? WEAPONS[by as keyof typeof WEAPONS] : null;
              return (
                <li key={by} style={tone(w ? w.color : ELEMENT_COLOR[by as Element])}>
                  {w ? <Gun id={w.id} /> : <i />}<span>{w ? w.name : OTHER[by as Element]}</span><em>{Math.round((dmg / total) * 100)}%</em>
                  <div className="meter"><i style={{ transform: `scaleX(${dmg / most})` }} /></div>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {s.build.length > 0 && <><h3>Сборка</h3><BuildRow s={s} /></>}
      {(e.night || e.mastery.length > 0 || next) && (
        <>
          <h3>Дальше</h3>
          <ul className="opened">
            {e.night && <li><b>Открыта сложность «{e.night}»</b></li>}
            {e.mastery.map((m) => <li key={m.id}><b>{WEAPONS[m.id].name}</b>: мастерство {m.level}, урон +{m.level * 2}%</li>)}
            {next && <li>{p.embers >= WEAPONS[next].cost ? <><b>{WEAPONS[next].name}</b>: углей уже хватает</> : <><b>{WEAPONS[next].name}</b>: осталось накопить <Ember />{WEAPONS[next].cost - p.embers}</>}</li>}
          </ul>
        </>
      )}
    </aside>
  );
}

export function End({ game, s }: { game: Game; s: UiState }) {
  const e = s.end;
  const said = useSaid(!!s.line);
  if (!e) return null;
  const deep = e.depth > 0;
  const dawn = e.win ? DAWNS[e.dawn - 1] : undefined;
  const co = !!s.lobby?.code;
  return (
    <div className={`end ${e.win ? "end-win" : "end-lose"} ${deep ? "end-deep" : ""}`}>
      <section>
        <h1>{e.win ? dawn?.title ?? "Рассвет" : deep ? "Бездна сомкнулась" : "Фонари погасли"}</h1>
        <p className="lead">{e.win ? (said ? undefined : dawn?.before) ?? dawn?.text ?? "Опять ей снилась та ночь. Мы приехали, разбудили и посидели рядом, пока не отпустило. А Кроха светил ей с крыши трамвая: здесь я, здесь." : deep ? "Кроха моргнул последний раз и свернулся клубком. Он подождёт. Свет, который вы вынесли с каждого яруса, уже наверху." : "Я всех подобрала, все тут, сопят под одним одеялом. Отогреемся и поедем снова. Подумаешь, темно. Нам не привыкать."}</p>
        {dawn && <p className="rivets">Рассвет {e.dawn} из {DAWNS.length}<span>{e.dawn < DAWNS.length ? `Заклёпок в крышке: ${RIVETS - e.dawn * RIVETS_PER_DAWN}` : "Крышки больше нет"}</span></p>}
        <div className="plate gain"><Ember /><b>+{e.embers}</b><span>углей для мастерской</span>{e.parts > 0 && <><Part /><b>+{e.parts}</b><span>деталей</span></>}</div>
        {e.levelUp > 0 && <div className="risen"><div className="medal"><i /><b>{levelFromXp(game.profile.xp)}</b></div><p><b>Новый уровень</b>Дерево ждёт в мастерской</p></div>}
        {deep && <div className="plate gain gain-deep"><Icon name="lamp" /><b>+{e.light}</b><span>света глубины</span><em>{e.points > 0 ? `Очков большого дерева: +${e.points}` : `До нового очка дерева: ${lightForPoint(deepPoints(game.profile.deep) + 1) - game.profile.deep}`}</em></div>}
        <dl className="stats">
          {deep && <div><dt>Бездна</dt><dd>{e.depth} ярус</dd></div>}
          <div><dt>Время</dt><dd>{formatTime(e.time)}</dd></div>
          <div><dt>Маяки</dt><dd>{e.beacons}</dd></div>
          <div><dt>Хозяева</dt><dd>{e.bosses}</dd></div>
          <div><dt>Поручения</dt><dd>{e.quests}</dd></div>
          <div><dt>Острова</dt><dd>{Math.min(e.stage + 1, 3)} из 3</dd></div>
        </dl>
        <ul className="crew">{e.names.map((n) => <li key={n.slot}><Face who={s.lobby?.players.find((p) => p.slot === n.slot)?.cls ?? game.profile.cls} /><b style={{ color: hex(PLAYER_COLORS[n.color] ?? PLAYER_COLORS[0]) }}>{n.name}</b><span>Погашено: {n.kills}</span></li>)}</ul>
        <div className="actions">
          {!co && <button className="primary" onClick={() => game.startSolo(Math.min(game.difficulty, DIFFICULTIES.length - 1))}>Ещё рейс</button>}
          {co && <button className="primary" onClick={() => game.toLobby()}>На станцию</button>}
          <button className="secondary" onClick={() => game.toMenu()}>В меню</button>
        </div>
      </section>
      <Report game={game} s={s} e={e} />
      {s.line && <Speech line={s.line} />}
    </div>
  );
}
