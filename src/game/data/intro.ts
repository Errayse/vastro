import type { Speaker } from "./story";

/** The opening film. It is shot in the game's own world by `scripts/film`, which reads these words for the promo cut too. */
export const INTRO_FILM = "/video/intro.webm";

export interface Caption {
  /** Seconds from the start of the film. */
  from: number;
  to: number;
  text: string;
  /** Somebody says it aloud; without a speaker it is the story itself. */
  who?: Speaker;
}

export const INTRO: readonly Caption[] = [
  { from: 1, to: 5.9, text: "Тысячу лет Вастро светила островам." },
  { from: 8.3, to: 11.2, text: "А потом треснула и погасла." },
  { from: 12.2, to: 14.9, text: "Из тишины вышла Тишь." },
  { from: 15.2, to: 18.3, text: "Она пьёт любой свет, какой находит." },
  { from: 18.8, to: 21.4, text: "Люди ушли." },
  { from: 22.4, to: 25.8, text: "Остались фарфоровые автоматы с тёплым фитилём внутри." },
  { from: 26.4, to: 31.9, who: "vera", text: "Трамвай номер ноль, конечная в небе. Билеты не проверяю, оружие тоже." },
  { from: 32.4, to: 36.6, who: "vera", text: "Держитесь за поручни. Рельсы кончаются через три минуты." },
  { from: 37.1, to: 40.4, text: "Девять маяков." },
  { from: 40.7, to: 44, text: "Три хозяина островов." },
  { from: 45.1, to: 48.8, who: "vera", text: "Есть искра! Удержите её, Тишь идёт на свет." },
  { from: 49.2, to: 51.3, text: "Потом рассвет. Если повезёт." },
  { from: 52.3, to: 55.2, who: "star", text: "Тепло. Кто там, внизу?" },
];
