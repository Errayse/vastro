import { useEffect } from "react";
import { clamp01, formatTime } from "@/game/core/util";
import { label, type Bind } from "@/game/data/binds";
import { CLASS_IDS, CLASSES, isClass } from "@/game/data/classes";
import { BOSS_TITLES, ENEMIES } from "@/game/data/enemies";
import { SPELLS } from "@/game/data/spells";
import { ELEMENT_COLOR, WEAPONS } from "@/game/data/weapons";
import type { Game } from "@/game/game";
import type { UiState } from "@/game/store";
import { SPEAKERS, type Said } from "@/game/story";
import { Art, Face, hex as css, tone } from "./art";
import { AbyssHud, Lull } from "./Abyss";
import { Icon, Part, Spark } from "./icons";

export function Hud({ game, s }: { game: Game; s: UiState }) {
  const h = s.hud;
  const { keys, hud: size } = game.profile.settings;
  const key = (id: Bind) => label(keys, id);
  // Everything is measured in rem, the small map on the canvas too.
  useEffect(() => {
    document.documentElement.style.setProperty("--ui", String(size));
    game.overlay.resize();
    return () => {
      document.documentElement.style.removeProperty("--ui");
      game.overlay.resize();
    };
  }, [game, size]);
  return (
    <>
      {h && (
        <div style={{ "--dark": h.abyss?.dark ?? 0 } as React.CSSProperties} className={`hud ${s.modal !== "none" || s.map ? "hud-dim" : ""}`}>
          {h.abyss && <div className="gloom" aria-hidden="true" />}
          {!!h.abyss?.lull && <Lull on={h.abyss.lull} />}
          <div className="hud-tl">
            <div key={h.level} className="lvl" title="Уровень отряда"><b><small>ур.</small>{h.level}</b><div className="meter"><i style={{ transform: `scaleX(${h.xp})` }} /></div></div>
            <div className="sparks"><Spark />{h.sparks}{h.phase === "camp" && <><Part />{h.parts}</>}</div>
            <ul className="team">
              {h.team.map((t) => (
                <li key={t.slot} className={t.down || t.dead ? "down" : ""}>
                  <Face who={s.lobby?.players.find((p) => p.slot === t.slot)?.cls ?? CLASS_IDS[0]} />
                  <div><span style={{ color: css(t.color) }}>{t.name}</span>{(t.down || t.dead) && <em>{t.dead ? "Погас" : "Гаснет"}</em>}<div className="meter" style={tone(t.color)}><i style={{ transform: `scaleX(${t.hp})` }} /></div></div>
                </li>
              ))}
            </ul>
          </div>
          <div className="hud-top">
            {h.boss ? (
              <div className="boss">
                <b>{ENEMIES[h.boss.type].name}</b><span>{BOSS_TITLES[h.boss.type]}</span>
                <div><i style={{ transform: `scaleX(${h.boss.hp})` }} /></div>
                {h.abyss && <AbyssHud a={h.abyss} keys={keys} />}
              </div>
            ) : h.lock ? (
              <div className="boss">
                <b>Зал заперт</b><span>Осталось врагов: {h.lock.left}</span>
                <div><i style={{ transform: `scaleX(${h.lock.left / h.lock.all})` }} /></div>
              </div>
            ) : h.phase === "delve" ? null : h.phase === "camp" ? (h.meter && h.meter.total > 0 && (
              <dl className={`dps ${h.meter.live ? "live" : ""}`} aria-label="Счётчик тира">
                <div><dt>В секунду</dt><dd>{Math.round(h.meter.dps)}</dd></div>
                <div><dt>Всего</dt><dd>{Math.round(h.meter.total)}</dd></div>
                <div><dt>Криты</dt><dd>{Math.round(h.meter.crit * 100)}%</dd></div>
              </dl>
            )) : h.phase === "abyss" ? h.abyss && <AbyssHud a={h.abyss} keys={keys} /> : (
              <div className="beacons" aria-label="Маяки">
                {h.beacons.map((b, i) => <i key={i} className={b >= 1 ? "lit" : h.active === i ? "hot" : ""} style={{ "--p": b } as React.CSSProperties} />)}
              </div>
            )}
          </div>
          <div className="hud-tr">
            {h.phase !== "camp" && <time>{formatTime(h.time)}</time>}
            <p>{h.objective}</p>
            {h.quest && (
              <div className="errand">
                <b>{h.quest.name}<time className={h.quest.t <= 10 ? "late" : ""}>{h.quest.t}</time></b>
                <p>{h.quest.todo}</p>
                <div><i style={{ transform: `scaleX(${h.quest.k})` }} /></div>
                {h.quest.count && <small>{h.quest.count}</small>}
              </div>
            )}
            {s.link === "stalled" && <p className="link-lost" role="status">Связь прервалась. Переподключаемся</p>}
          </div>
          {h.power && (
            <div className={`power power-${h.power.tone}`} role="status">
              <b>{h.power.name}</b><span>{h.power.text}</span>
              <div><i style={{ transform: `scaleX(${h.power.k})` }} /></div>
            </div>
          )}
          <div className="hud-bl">
            <div className="vital">
              <div className="vital-top">
                <b>{Math.ceil(h.hp)}</b>
                <div className="dashes">{Array.from({ length: h.maxDashes }, (_, i) => <i key={i} style={{ "--p": i < h.dashes ? 1 : i === h.dashes ? h.dashFill : 0 } as React.CSSProperties} />)}</div>
              </div>
              <div className={h.hp / h.maxHp < 0.3 ? "bar low" : "bar"}>
                <i style={{ transform: `scaleX(${clamp01(h.hp / h.maxHp)})` }} />
                <s className="head" style={{ left: `${clamp01(h.hp / h.maxHp) * 100}%` }} />
                {(h.maxShield > 0 || h.shield > 0) && <u className={h.shield > h.maxShield + 1 ? "over" : ""} style={{ transform: `scaleX(${Math.min(1, h.shield / Math.max(h.maxShield, 1))})` }} />}
              </div>
            </div>
          </div>
          <div className="hud-br">
            <div className="spells">
              <div className={h.skill.cd > 0 ? "spell skill" : "spell skill ready"} style={{ "--p": h.skill.cd / Math.max(h.skill.max, 0.01), "--a": h.skill.active, color: css(CLASSES[h.skill.cls].color) } as React.CSSProperties}>
                <Art id={h.skill.cls} /><kbd>{key("skill")}</kbd>{h.skill.cd > 0 && h.skill.active <= 0 && <span>{Math.ceil(h.skill.cd)}</span>}
                {h.skill.pips && h.skill.pips.n > 0 && <u aria-hidden="true">{Array.from({ length: h.skill.pips.max }, (_, i) => <i key={i} className={i < (h.skill.pips?.n ?? 0) ? "on" : ""} />)}</u>}
              </div>
              {h.spells.map((sp, i) => (
                <div key={sp.id} className={sp.cd > 0 ? "spell" : "spell ready"} style={{ "--p": sp.cd / Math.max(sp.max, 0.01), color: css(ELEMENT_COLOR[SPELLS[sp.id].element]) } as React.CSSProperties}>
                  <Art id={sp.id} /><kbd>{key(i ? "spell2" : "spell1")}</kbd>{sp.cd > 0 && <span>{Math.ceil(sp.cd)}</span>}
                </div>
              ))}
              <div className={h.trick.on || h.trick.k >= 1 ? "spell ready" : "spell"} style={{ "--p": 1 - h.trick.k, color: css(CLASSES[h.trick.cls].color) } as React.CSSProperties}>
                <Art id={CLASSES[h.trick.cls].trick.art} /><kbd>{key("trick")}</kbd>{h.trick.cd > 0 && !h.trick.on && <span>{Math.ceil(h.trick.cd)}</span>}
              </div>
            </div>
            <div className="ammo">
              <div><span style={{ color: css(h.seal ? ELEMENT_COLOR[h.seal] : WEAPONS[h.weapon].color) }}>{h.seal && <Icon name="seal" className="seal" />}{WEAPONS[h.weapon].name}</span><small><kbd>{key("swap")}</kbd> {WEAPONS[h.other].name}</small></div>
              {h.mag > 0 && <><b className={h.ammo <= h.mag * 0.25 ? "low" : ""}>{h.reloading > 0 ? <i style={{ transform: `scaleX(${h.reloading})` }} /> : h.ammo}</b><em>/{h.mag}</em></>}
            </div>
          </div>
          {h.picks > 0 && !h.down && (
            <div key={h.picks} className="picks" role="status">
              <span className="picks-fan" aria-hidden="true"><i /><i /><i /></span>
              <p><b>{h.picks > 1 ? `Ждут осколки: ${h.picks}` : "Осколок ждёт"}</b><span><kbd>{key("perks")}</kbd> выбрать усиление</span></p>
            </div>
          )}
          <div className="hud-bottom">
            {h.hint && (
              <p key={h.hint.text} className={h.hint.done ? "hint hint-done" : "hint"} role="status">
                {h.hint.keys.map((k) => <kbd key={k}>{k}</kbd>)}<span>{h.hint.text}</span>
              </p>
            )}
            {h.prompt && (
              <div className={h.prompt.bad ? "prompt bad" : "prompt"}>
                <kbd style={{ "--p": h.prompt.hold } as React.CSSProperties}>{key("use")}</kbd>{h.prompt.text}
              </div>
            )}
          </div>
          {h.down && (
            <div className="downed" role="status">
              <b>{h.down.dead ? "Фитиль погас" : "Ты гаснешь"}</b>
              <span>{h.down.dead ? h.phase === "abyss" ? "Вернёшься, когда отряд пройдёт ярус" : "Вернёшься, когда вспыхнет следующий маяк" : h.down.spare ? `Запасной фитиль загорится через ${Math.ceil(h.down.t)}` : h.team.length ? `Товарищ может вернуть тебе огонь. ${Math.ceil(h.down.t)}` : "Огонь уходит"}</span>
            </div>
          )}
        </div>
      )}
      {s.banner && !s.grown && s.modal === "none" && <div key={s.banner.id} className={`banner banner-${s.banner.tone}`}><h2>{s.banner.title}</h2><p>{s.banner.sub}</p></div>}
      {s.grown && s.modal === "none" && !s.map && <LevelUp key={s.grown.id} level={s.grown.level} perks={key("perks")} />}
      <ul className="toasts" aria-live="polite">{s.toasts.map((t) => <li key={t.id} className={`toast-${t.tone}`}><b>{t.text}</b>{t.sub && <span>{t.sub}</span>}</li>)}</ul>
      {s.line && s.modal !== "letter" && s.modal !== "perks" && s.modal !== "trophy" && <Speech line={s.line} />}
      {!s.locked && s.modal === "none" && <button className="relock" onClick={() => game.input.lock()}>Нажми, чтобы продолжить</button>}
    </>
  );
}

/** The medal of a new level, struck in the middle of the screen. */
function LevelUp({ level, perks }: { level: number; perks: string }) {
  return (
    <div className="grown" role="status">
      <div className="medal"><i /><b>{level}</b></div>
      <h2>Новый уровень</h2>
      <p>Немного здоровья вернулось, осколок ждёт. <kbd>{perks}</kbd></p>
    </div>
  );
}

/** The crew's radio: who speaks now and what it answers. Heroes sit on the right, the tram and the star on the left. */
export function Speech({ line }: { line: NonNullable<UiState["line"]> }) {
  return (
    <div className="talk" aria-live="polite">
      {line.prev && <Bubble said={line.prev} past />}
      <Bubble key={line.id} said={line} />
    </div>
  );
}

function Bubble({ said, past = false }: { said: Said; past?: boolean }) {
  const hero = isClass(said.who);
  const color = isClass(said.who) ? CLASSES[said.who].color : said.who === "star" ? 0xffd98a : 0xffb45c;
  return (
    <div className={`bubble ${hero ? "bubble-hero" : ""} ${past ? "bubble-past" : ""} bubble-${said.who}`} style={tone(color)} aria-hidden={past}>
      <Face who={said.who} />
      <p><b>{SPEAKERS[said.who]}</b>{said.text}</p>
    </div>
  );
}
