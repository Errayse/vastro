import type { Speaker } from "./story";

/** The opening film: grown Vera tells what happened to the star. `scripts/film` joins its clips and reads these words for the promo cut too. */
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
  { from: 1.7, to: 6.67, text: "Когда мне было восемь, мой папа погасил звезду.", voice: [[2.2, "vera_01"]] },
  { from: 7.9, to: 12.58, text: "До того вечера у нас и слова такого не было, «темно».", voice: [[8.4, "vera_02"]] },
  { from: 12.7, to: 17.6, text: "Мы писали ей мелом на крышах: про двойки, про кошку.", voice: [[13.2, "vera_03"]] },
  { from: 17.6, to: 21.46, text: "И к утру она, честное слово, всё знала.", voice: [[17.9, "vera_04"]] },
  { from: 21.46, to: 26.04, text: "В то лето она разгорелась так, что море ушло от берега.", voice: [[21.7, "vera_05"]] },
  { from: 26.04, to: 30.49, text: "Весь город собирал ракушки, и все были счастливы.", voice: [[26.2, "vera_06"]] },
  { from: 30.65, to: 33.22, text: "Только папа перестал спать.", voice: [[31.15, "vera_07"]] },
  { from: 33.22, to: 37.24, text: "Он был ламповый мастер и знал про свет то…", voice: [[33.4, "vera_08"]] },
  { from: 38.2, to: 41.5, text: "…о чём за ужином не говорят.", voice: [[38.7, "vera_09"]] },
  { from: 43.0, to: 45.18, text: "«Что ты считаешь?»", voice: [[43.5, "vera_10"]] },
  { from: 45.18, to: 50.06, text: "«Чертежи, Верочка», сказал он и накрыл листок ладонью.", voice: [[45.6, "vera_11"], [47.2, "vera_12"]] },
  { from: 50.06, to: 55.37, text: "За городом выросла медная крышка, огромная, как остров.", voice: [[50.3, "vera_13"]] },
  { from: 55.37, to: 61.03, text: "Я всем хвасталась: это мой папа делает, для ярмарки.", voice: [[55.6, "vera_14"]] },
  { from: 61.1, to: 64.52, text: "В тот вечер ждали салюта.", voice: [[61.6, "vera_15"]] },
  { from: 64.8, to: 68.57, text: "Все вышли и подняли головы.", voice: [[65.3, "vera_16"]] },
  { from: 85.3, to: 88.38, text: "Он хотел, чтобы она поспала.", voice: [[85.8, "vera_17"]] },
  { from: 88.38, to: 92.1, text: "Укрыл, как укрывают ребёнка.", voice: [[88.6, "vera_18"]] },
  { from: 92.6, to: 97.15, text: "И никто не подумал, что ей будет сниться.", voice: [[93.1, "vera_19"]] },
  { from: 100.4, to: 104.67, text: "Меня он посадил в трамвай и сунул в руки фонарь.", voice: [[100.9, "vera_20"]] },
  { from: 104.67, to: 108.68, text: "«Держи повыше, говорит, я следующим».", voice: [[105.1, "vera_21"]] },
  { from: 110.0, to: 113.06, text: "А следующего не было.", voice: [[110.5, "vera_22"]] },
  { from: 113.9, to: 117.77, text: "Двадцать лет держу, пап.", voice: [[114.4, "vera_23"]] },
  { from: 118.1, to: 122.18, text: "Следующим, выходит, еду я.", voice: [[118.6, "vera_24"]] },
  { from: 130.1, to: 133.5, who: "star", text: "Тепло. Кто там, внизу?" },
];
