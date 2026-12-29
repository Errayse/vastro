/** The golden line between two gems; `at` is how far the star has run, 0 to 1. Without it the star waits at the start. */
export function Loading({ at = 0, text }: { at?: number; text: string }) {
  const percent = Math.round(at * 100);
  return (
    <div className="loading">
      <p>Загрузка <b>{percent}%</b></p>
      <div className="line" role="progressbar" aria-label="Загрузка" aria-valuenow={percent} style={{ "--at": at } as React.CSSProperties}>
        <i className="line-fill" /><i className="line-run"><img className="line-sparks" src="/ui/line/sparks.webp" alt="" /><img className="line-star" src="/ui/line/star.webp" alt="" /></i>
        <img className="line-gem" src="/ui/line/gem.webp" alt="" /><img className="line-gem" src="/ui/line/gem.webp" alt="" />
      </div>
      <small>{text}</small>
    </div>
  );
}
