import { pc } from "./platform";

/** Written by `scripts/pack.mjs`: where each file of `public/` lies in its pack. */
interface Pack {
  file: string;
  size: number;
  files: Record<string, [from: number, size: number]>;
}

const TRIES = 5;
/** The hosting asks to come back within a minute. */
const LONGEST_WAIT = 60;

const packed = new Map<string, { from: number; size: number; pack: Promise<ArrayBuffer> }>();
const pictures = new Map<string, string>();

/** Asking again will not help. */
class Refused extends Error {}

/** A refused or broken request is repeated: without it a sound or a model would be missing until the next visit. */
async function get(url: string): Promise<Response> {
  for (let i = 1; ; i++) {
    let wait = 2 ** (i - 1);
    try {
      const r = await fetch(url);
      if (r.ok) return r;
      if ((r.status !== 429 && r.status < 500) || i === TRIES) throw new Refused(`${url}: ${r.status}`);
      wait = Math.min(LONGEST_WAIT, Number(r.headers.get("retry-after")) || wait);
    } catch (err) {
      if (err instanceof Refused) throw err;
      if (i === TRIES) throw new Refused(`${url}: ${err}`);
    }
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
}
async function download({ file, size }: Pack, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  for (let i = 1; ; i++) {
    let at = 0;
    try {
      const r = await get(`/pack/${file}`);
      if (!r.body) return await r.arrayBuffer();
      const all = new Uint8Array(size);
      const reader = r.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        all.set(value, at);
        at += value.length;
        onBytes(value.length);
      }
      if (at !== size) throw new Error(`${file}: ${at} of ${size} bytes`);
      return all.buffer;
    } catch (err) {
      onBytes(-at);
      if (err instanceof Refused || i === TRIES) throw err;
    }
  }
}

/** Starts downloading the packs and answers whether there are any. The Windows app reads its files from the disk. */
export async function openPacks(onProgress: (f: number) => void): Promise<boolean> {
  if (pc) return false;
  let list: Pack[];
  try {
    list = (await (await get("/pack/index.json")).json()) as Pack[];
  } catch {
    return false;
  }
  const total = list.reduce((n, p) => n + p.size, 0);
  let got = 0;
  for (const p of list) {
    const pack = download(p, (n) => onProgress((got += n) / total));
    pack.catch(() => {});
    for (const [name, [from, size]] of Object.entries(p.files)) packed.set(name, { from, size, pack });
  }
  return true;
}

/** Contents of a file of `public/`. */
export async function readFile(name: string): Promise<ArrayBuffer> {
  const p = packed.get(name);
  if (p) {
    try {
      return (await p.pack).slice(p.from, p.from + p.size);
    } catch {
      // The pack is out of reach; the file itself may not be.
    }
  }
  return (await get(`/${name}`)).arrayBuffer();
}

/** Turns the packed pictures into addresses that `picture` hands out without a request. */
export async function openPictures(): Promise<void> {
  await Promise.all([...packed.keys()].filter((n) => n.startsWith("ui/") && !pictures.has(n)).map(async (n) => {
    try {
      pictures.set(n, URL.createObjectURL(new Blob([await readFile(n)], { type: "image/webp" })));
    } catch {
      // `picture` falls back to the plain address.
    }
  }));
}

/** Address of a picture from `public/ui`. */
export const picture = (name: string) => pictures.get(`ui/${name}`) ?? `/ui/${name}`;

/** Everything has been read: lets the memory go. */
export function closePacks(): void {
  packed.clear();
}
