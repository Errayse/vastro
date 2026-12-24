"use client";

import dynamic from "next/dynamic";

/** The game touches WebGL, audio and localStorage at once, so it never renders on the server. */
export const Loader = dynamic(() => import("./App").then((m) => m.App), {
  ssr: false,
  loading: () => <main className="boot"><h1 className="wordmark">Вастро</h1></main>,
});
