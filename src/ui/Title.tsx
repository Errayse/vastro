import { useEffect, useRef } from "react";
import { TITLE, titleScene, type TitleScene } from "./titleScene";

/** Wide enough for the painting, cheap enough for a weak video card. */
const MAX_WIDTH = 1920;

/** The living title painting. It stays mounted from the loading screen to the menu, so nothing blinks between them. */
export function Title() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    let scene: TitleScene | null = null;
    let frame = 0;
    let gone = false;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const aim = [0, 0];
    const look: [number, number] = [0, 0];
    const move = (e: PointerEvent) => {
      aim[0] = (e.clientX / innerWidth) * 2 - 1;
      aim[1] = (e.clientY / innerHeight) * 2 - 1;
    };
    const draw = (now: number) => {
      const k = Math.min(1, MAX_WIDTH / innerWidth, devicePixelRatio);
      const w = Math.round(innerWidth * k);
      const h = Math.round(innerHeight * k);
      if (c.width !== w || c.height !== h) Object.assign(c, { width: w, height: h });
      const t = now / 1000;
      look[0] += (aim[0] + Math.sin(t * 0.17) * 0.5 - look[0]) * 0.03;
      look[1] += (aim[1] * 0.6 + Math.sin(t * 0.13) * 0.3 - look[1]) * 0.03;
      scene?.draw(t % 3600, look);
      c.classList.add("on");
      if (!still) frame = requestAnimationFrame(draw);
    };
    titleScene(c).then((s) => {
      if (gone) return s?.dispose();
      scene = s;
      if (s) frame = requestAnimationFrame(draw);
    }).catch(() => {});
    addEventListener("pointermove", move);
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      removeEventListener("pointermove", move);
      scene?.dispose();
    };
  }, []);
  return <div className="title"><img src={TITLE.scene} alt="" draggable={false} /><canvas ref={canvas} aria-hidden /></div>;
}
