/** What the Windows app adds to the page; see desktop/preload.cjs. */
export interface PcBridge {
  /** Origin of the public site, for links that friends open in a browser. */
  readonly site: string;
  readonly version: string;
  quit(): void;
  setFullscreen(on: boolean): void;
  isFullscreen(): Promise<boolean>;
  /** Also reports changes made with F11 and Alt+Enter. Returns a function that unsubscribes. */
  onFullscreen(cb: (on: boolean) => void): () => void;
}

declare global {
  interface Window {
    vastroPc?: PcBridge;
  }
}

/** Null in a browser and during server rendering. */
export const pc: PcBridge | null = typeof window === "undefined" ? null : (window.vastroPc ?? null);

/** The page's own origin is useless in links on PC, where it is app://vastro. */
export const siteOrigin = (): string => pc?.site ?? window.location.origin;
