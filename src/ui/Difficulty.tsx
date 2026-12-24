import { DIFFICULTIES } from "@/game/data/meta";
import { Icon } from "./icons";

export function Difficulty({ value, max, onChange }: { value: number; max: number; onChange?: (d: number) => void }) {
  const d = DIFFICULTIES[value];
  return (
    <div className="nights">
      <div className="night-row" role="radiogroup" aria-label="Сложность">
        {DIFFICULTIES.map((n, i) => {
          const locked = i >= max;
          return (
            <button key={n.name} className="night" role="radio" aria-checked={i === value} disabled={locked || (!onChange && i !== value)} title={locked ? `Откроется после рейса «${DIFFICULTIES[i - 1].name}»` : undefined} onClick={() => onChange?.(i)}>
              {locked ? <Icon name="lock" /> : <span className="moon" style={{ "--n": i / (DIFFICULTIES.length - 1) } as React.CSSProperties} />}
              <b>{n.name}</b>
            </button>
          );
        })}
      </div>
      <p>{d.desc}. <span>Углей ×{String(d.reward).replace(".", ",")}</span></p>
    </div>
  );
}
