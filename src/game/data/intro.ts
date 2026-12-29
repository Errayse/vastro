import type { Speaker } from "./story";

/** The opening film: grown Vera tells what happened to the star. `scripts/film` paints it and reads these words for the promo cut too. */
export const INTRO_FILM = "/video/intro.webm";

export interface Caption {
  /** Seconds from the start of the film. */
  from: number;
  to: number;
  text: string;
  /** Somebody says it aloud; without a speaker it is Vera telling the story. */
  who?: Speaker;
}

export const INTRO: readonly Caption[] = [
  { from: 1, to: 5.7, text: "Когда мне было восемь, мой папа погасил звезду." },
  { from: 6.4, to: 9.9, text: "До того вечера у нас и слова такого не было, «темно»." },
  { from: 10.1, to: 13.2, text: "Мы писали ей мелом на крышах: про двойки, про кошку." },
  { from: 13.5, to: 16.6, text: "И к утру она, честное слово, всё знала." },
  { from: 17.4, to: 21.1, text: "В то лето она разгорелась так, что море ушло от берега." },
  { from: 21.3, to: 24.7, text: "Весь город собирал ракушки, и все были счастливы." },
  { from: 25.3, to: 28.7, text: "Только папа перестал спать. Он был ламповый мастер" },
  { from: 28.9, to: 32.6, text: "и знал про свет то, о чём за ужином не говорят." },
  { from: 33.3, to: 36.1, text: "«Что ты считаешь?» «Чертежи, Верочка»," },
  { from: 36.2, to: 39.1, text: "сказал он и накрыл листок ладонью." },
  { from: 40.0, to: 43.9, text: "За городом выросла медная крышка, огромная, как остров." },
  { from: 44.1, to: 48.1, text: "Я всем хвасталась: это мой папа делает, для ярмарки." },
  { from: 49.09, to: 53.59, text: "В тот вечер ждали салюта. Все вышли и подняли головы." },
  { from: 72.29, to: 76.09, text: "Он хотел, чтобы она поспала. Укрыл, как укрывают ребёнка." },
  { from: 76.29, to: 79.59, text: "И никто не подумал, что ей будет сниться." },
  { from: 80.39, to: 83.79, text: "Меня он посадил в трамвай и сунул в руки фонарь." },
  { from: 83.99, to: 86.79, text: "«Держи повыше, говорит, я следующим»." },
  { from: 88.19, to: 90.19, text: "А следующего не было." },
  { from: 91.19, to: 93.69, text: "Двадцать лет держу, пап." },
  { from: 94.39, to: 97.49, text: "Следующим, выходит, еду я." },
  { from: 99.99, to: 103.09, who: "star", text: "Тепло. Кто там, внизу?" },
];
