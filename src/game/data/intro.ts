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
  /** When Vera says it and with which takes of scripts/film/voice. Her voice is already in the film, the game only shows the words. */
  voice?: readonly (readonly [number, string])[];
}

export const INTRO: readonly Caption[] = [
  { from: 1.2, to: 6.04, text: "Когда мне было восемь, мой папа погасил звезду.", voice: [[1.7, "vera_01"]] },
  { from: 6.2, to: 10.8, text: "До того вечера у нас и слова такого не было, «темно».", voice: [[6.7, "vera_02"]] },
  { from: 10.8, to: 15.3, text: "Мы писали ей мелом на крышах: про двойки, про кошку.", voice: [[11.3, "vera_03"]] },
  { from: 15.3, to: 19.1, text: "И к утру она, честное слово, всё знала.", voice: [[15.8, "vera_04"]] },
  { from: 19.1, to: 24.4, text: "В то лето она разгорелась так, что море ушло от берега.", voice: [[19.6, "vera_05"]] },
  { from: 24.4, to: 29.0, text: "Весь город собирал ракушки, и все были счастливы.", voice: [[24.9, "vera_06"]] },
  { from: 29.0, to: 31.25, text: "Только папа перестал спать.", voice: [[29.5, "vera_07"]] },
  { from: 31.25, to: 38.1, text: "Он был ламповый мастер и знал про свет то, о чём за ужином не говорят.", voice: [[31.75, "vera_08"]] },
  { from: 38.1, to: 39.75, text: "«Что ты считаешь?»", voice: [[38.6, "vera_09"]] },
  { from: 39.75, to: 45.1, text: "«Чертежи, Верочка», сказал он и накрыл листок ладонью.", voice: [[40.25, "vera_10"]] },
  { from: 45.1, to: 50.0, text: "За городом выросла медная крышка, огромная, как остров.", voice: [[45.6, "vera_11"]] },
  { from: 50.0, to: 55.91, text: "Я всем хвасталась: это мой папа делает, для ярмарки.", voice: [[50.5, "vera_12"]] },
  { from: 55.91, to: 61.36, text: "В тот вечер ждали салюта. Все вышли и подняли головы.", voice: [[56.41, "vera_13"], [58.45, "vera_14"]] },
  { from: 79.21, to: 83.81, text: "Он хотел, чтобы она поспала. Укрыл, как укрывают ребёнка.", voice: [[79.71, "vera_15"], [81.89, "vera_16"]] },
  { from: 83.81, to: 88.01, text: "И никто не подумал, что ей будет сниться.", voice: [[84.31, "vera_17"]] },
  { from: 88.01, to: 91.91, text: "Меня он посадил в трамвай и сунул в руки фонарь.", voice: [[88.51, "vera_18"]] },
  { from: 91.91, to: 95.71, text: "«Держи повыше, говорит, я следующим».", voice: [[92.41, "vera_19"]] },
  { from: 95.71, to: 98.55, text: "А следующего не было.", voice: [[96.21, "vera_20"]] },
  { from: 98.81, to: 101.86, text: "Двадцать лет держу, пап.", voice: [[99.31, "vera_21"]] },
  { from: 102.01, to: 105.37, text: "Следующим, выходит, еду я.", voice: [[102.51, "vera_22"]] },
  { from: 107.61, to: 111.21, who: "star", text: "Тепло. Кто там, внизу?" },
];
