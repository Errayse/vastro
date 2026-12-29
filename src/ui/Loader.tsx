"use client";

import dynamic from "next/dynamic";
import { Logo } from "./Logo";

/** The game touches WebGL, audio and localStorage at once, so it never renders on the server. */
export const Loader = dynamic(() => import("./App").then((m) => m.App), {
  ssr: false,
  loading: () => <main className="boot"><Logo lit={0} /><p>Загружаем игру</p><p className="boot-late">Долго не открывается? Обнови страницу или открой её в отдельной вкладке.</p></main>,
});
