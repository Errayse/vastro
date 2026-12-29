/** The game's name as it is drawn everywhere; `lit` is how far its light has spread, 0 to 1. */
export function Logo({ lit = 1, className = "" }: { lit?: number; className?: string }) {
  return (
    <h1 className={`logo ${className}`}>
      <span className="sr-only">Вастро</span>
      {lit < 1 && <img src="/ui/logo-dark.svg" alt="" draggable={false} />}
      <img src="/ui/logo.svg" alt="" draggable={false} style={lit < 1 ? { clipPath: `inset(-10% ${(1 - lit) * 100}% -10% 0)` } : undefined} />
    </h1>
  );
}
