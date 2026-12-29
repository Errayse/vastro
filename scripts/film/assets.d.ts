declare module "*.svg?url&no-inline" { const url: string; export default url; }
declare module "*.woff2?url" { const url: string; export default url; }
/** Written by `scripts/logo/build.py --film` just before the shooting. */
declare module "*/track.json" {
  const art: { width: number; height: number; car: number; stop: number; star: [number, number, number]; track: [number, number][] };
  export default art;
}
