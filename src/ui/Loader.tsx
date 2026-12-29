"use client";

import dynamic from "next/dynamic";
import { Loading } from "./Loading";
import { Logo } from "./Logo";
import { TITLE } from "./titleScene";

/** The game touches WebGL, audio and localStorage at once, so it never renders on the server. */
export const Loader = dynamic(() => import("./App").then((m) => m.App), {
  ssr: false,
  loading: () => <main className="boot"><div className="title"><img src={TITLE.scene} alt="" /></div><Logo lit={0} /><Loading text="Открываем игру" /><p className="boot-late">Долго не открывается? Обнови страницу или открой её в отдельной вкладке.</p></main>,
});
