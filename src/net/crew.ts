import { pc, type CrewJoin } from "../lib/platform";
import { SITE_API } from "./signaling";

/** Who keeps the room: this PC, which needs the Windows app, or the site. */
export type HostPlace = "pc" | "site";

export const DEFAULT_PLACE: HostPlace = pc ? "pc" : "site";

const SITE_CODE = /^[A-Z2-9]{5}$/;
const CREW_CODE = /^[A-Z2-9]{20}$/;

const NOT_FOUND = "Комната не найдена. Проверьте код.";
const ONLY_IN_APP = "Это код отряда на компьютере игрока. Он работает только в приложении для Windows.";
const CANNOT_HOST = "Не удалось открыть отряд на этом компьютере. Перезапустите игру или создайте отряд через сайт.";

const crewApi = (id: string) => `/crew/${id}${SITE_API}`;
const plain = (code: string) => code.toUpperCase().replace(/[\s-]/g, "");

/** The length of a code tells whether it leads to the site or to a player's PC. */
export const codePlace = (code: string): HostPlace => (CREW_CODE.test(plain(code)) ? "pc" : "site");

let place = DEFAULT_PLACE;
/** Decides where the next `hostRoom` opens its room. */
export function setHostPlace(next: HostPlace): void {
  place = next;
}

/** Path of the room API for a new room, and what to do if the room cannot be made there. */
export async function openHost(): Promise<{ api: string; abandon: () => void }> {
  switch (place) {
    case "site":
      return { api: SITE_API, abandon: () => {} };
    case "pc": {
      if (!pc) throw new Error(ONLY_IN_APP);
      const { crew } = pc;
      try {
        return { api: crewApi((await crew.host()).id), abandon: () => void crew.close() };
      } catch {
        throw new Error(CANNOT_HOST);
      }
    }
    default: {
      const unhandled: never = place;
      return unhandled;
    }
  }
}

function refusal(reason: Extract<CrewJoin, { ok: false }>["reason"]): string {
  switch (reason) {
    case "bad-code":
      return "В коде опечатка. Проверьте его и введите ещё раз.";
    case "no-answer":
      return "Компьютер хоста не отвечает. Проверьте, что отряд открыт и что хост разрешил игре доступ в брандмауэре Windows.";
    case "closed":
      return "Этот отряд уже закрыт. Попросите у хоста новый код.";
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

/** Finds the room that a typed code leads to. */
export async function findRoom(typed: string): Promise<{ api: string; code: string }> {
  const code = plain(typed);
  if (SITE_CODE.test(code)) return { api: SITE_API, code };
  if (!CREW_CODE.test(code)) throw new Error(NOT_FOUND);
  if (!pc) throw new Error(ONLY_IN_APP);
  const answer = await pc.crew.join(code);
  if (!answer.ok) throw new Error(refusal(answer.reason));
  return { api: crewApi(answer.id), code: answer.room };
}
