import type { Speaker } from "@/game/data/story";
import type { WeaponId } from "@/game/data/weapons";
import { picture } from "@/lib/files";

export const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
/** Sets the accent colour of a plate and everything on it. */
export const tone = (c: number | string, more: Record<string, string | number> = {}) =>
  ({ "--c": typeof c === "number" ? hex(c) : c, ...more }) as React.CSSProperties;

/** Painted picture of a card, a spell, an ability or a seal; `id` is the file name in `public/ui/art`. */
export const Art = ({ id, className = "art" }: { id: string; className?: string }) =>
  <img className={className} src={picture(`art/${id}.webp`)} alt="" draggable={false} />;
/** Portrait medallion. */
export const Face = ({ who, className = "" }: { who: Speaker; className?: string }) =>
  <img className={`face ${className}`} src={picture(`face_${who}.webp`)} alt="" draggable={false} />;
export const Gun = ({ id }: { id: WeaponId }) => <img className="gun" src={picture(`w_${id}.webp`)} alt="" draggable={false} />;

/** A row of lamps: `n` of `max` are lit. */
export const Lamps = ({ n, max, label }: { n: number; max: number; label: string }) => (
  <span className="lamps" role="img" aria-label={`${label}: ${n} из ${max}`}>
    {Array.from({ length: max }, (_, i) => <i key={i} className={i < n ? "lit" : ""} />)}
  </span>
);
