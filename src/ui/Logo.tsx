import { TITLE } from "./titleScene";

/** The game's name as it stands in the title painting; `lit` is how far its light has spread, 0 to 1. */
export function Logo({ lit = 1 }: { lit?: number }) {
  return (
    <h1 className="logo">
      <span className="sr-only">Вастро</span>
      {lit < 1 && <img className="logo-dark" src={TITLE.logo} alt="" draggable={false} />}
      <img src={TITLE.logo} alt="" draggable={false} style={lit < 1 ? { clipPath: `inset(0 ${(1 - lit) * 100}% 0 0)` } : undefined} />
    </h1>
  );
}
