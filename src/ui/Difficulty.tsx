import { DIFFICULTIES } from "@/game/data/meta";

export function Difficulty({ value, max, onChange }: { value: number; max: number; onChange?: (d: number) => void }) {
  return (
    <div className="diff" role="radiogroup" aria-label="Сложность">
      {DIFFICULTIES.map((d, i) => {
        const locked = i >= max;
        return (
          <button key={d.name} role="radio" aria-checked={i === value} disabled={locked || (!onChange && i !== value)} onClick={() => onChange?.(i)}>
            <b>{d.name}</b>
            <span>{locked ? `Пройди «${DIFFICULTIES[i - 1].name}»` : d.desc}</span>
            <em>×{String(d.reward).replace(".", ",")} углей</em>
          </button>
        );
      })}
    </div>
  );
}
