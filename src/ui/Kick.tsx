import { useState } from "react";
import type { Game } from "@/game/game";

/** For the host: sends a player away on the second press. */
export function Kick({ game, slot, name }: { game: Game; slot: number; name: string }) {
  const [sure, setSure] = useState(false);
  return (
    <button className="kick" aria-label={sure ? `Точно исключить: ${name}` : `Исключить: ${name}`} onBlur={() => setSure(false)} onClick={() => (sure ? game.expel(slot) : setSure(true))}>
      {sure ? "Точно?" : "Исключить"}
    </button>
  );
}
