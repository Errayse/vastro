import { formatTime } from "@/game/core/util";
import { DIFFICULTIES, levelFromXp, PLAYER_COLORS } from "@/game/data/meta";
import type { Game } from "@/game/game";
import type { UiState } from "@/game/store";
import { Speech } from "./Hud";
import { Face, hex } from "./art";
import { deepPoints, lightForPoint } from "@/game/data/abyss";
import { Ember, Icon, Part } from "./icons";

export function End({ game, s }: { game: Game; s: UiState }) {
  const e = s.end;
  if (!e) return null;
  const deep = e.depth > 0;
  const co = !!s.lobby?.code;
  return (
    <div className={`end ${e.win ? "end-win" : "end-lose"} ${deep ? "end-deep" : ""}`}>
      <section>
        <h1>{e.win ? "Рассвет" : deep ? "Бездна сомкнулась" : "Фонари погасли"}</h1>
        <p className="lead">{e.win ? "Крышка сорвана, и Вастро проснулась. Она проживёт недолго для звезды, зато светит по-настоящему. На островах скрипят ставни: кто-то возвращается домой." : deep ? "Кроха моргнул последний раз и свернулся клубком. Он подождёт. Свет, который вы вынесли с каждого яруса, уже наверху." : "Тишь сомкнулась, но маяки помнят тепло. Трамвай уйдёт снова."}</p>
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
      {s.line && <Speech line={s.line} />}
    </div>
  );
}
