/**
 * Timers that keep their pace in a hidden tab: browsers throttle page timers there,
 * but not timers inside a worker.
 */
type Pending = { ms: number; run: () => void; local?: ReturnType<typeof setTimeout> };

const WORKER_SOURCE = `
const timers = new Map();
onmessage = ({ data: { id, ms } }) => {
  clearTimeout(timers.get(id));
  timers.delete(id);
  if (ms >= 0) timers.set(id, setTimeout(() => { timers.delete(id); postMessage(id); }, ms));
};`;

const pending = new Map<number, Pending>();
let nextId = 1;
let worker: Worker | null | undefined;

function fire(id: number): void {
  const timer = pending.get(id);
  if (!timer) return;
  pending.delete(id);
  timer.run();
}

function armLocally(id: number, timer: Pending): void {
  timer.local = setTimeout(() => fire(id), timer.ms);
}

function abandonWorker(): void {
  worker?.terminate();
  worker = null;
  for (const [id, timer] of pending) if (timer.local === undefined) armLocally(id, timer);
}

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "text/javascript" }));
    worker = new Worker(url);
    worker.onmessage = (event: MessageEvent<number>) => fire(event.data);
    // A content security policy reports a blocked worker here, not by throwing.
    worker.onerror = abandonWorker;
  } catch {
    worker = null;
  }
  return worker;
}

/** Runs `run` once after `ms`; returns a function that cancels it. */
export function after(ms: number, run: () => void): () => void {
  const id = nextId++;
  const timer: Pending = { ms, run };
  pending.set(id, timer);
  const target = getWorker();
  if (target) target.postMessage({ id, ms });
  else armLocally(id, timer);
  return () => {
    if (!pending.delete(id)) return;
    if (timer.local !== undefined) clearTimeout(timer.local);
    else worker?.postMessage({ id, ms: -1 });
  };
}

/** Runs `run` every `ms`; returns a function that stops it. */
export function every(ms: number, run: () => void): () => void {
  let cancel = () => {};
  let stopped = false;
  const arm = () => {
    cancel = after(ms, () => {
      run();
      if (!stopped) arm();
    });
  };
  arm();
  return () => {
    stopped = true;
    cancel();
  };
}
