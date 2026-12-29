import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export const APP_SCHEME = "app";
export const APP_HOST = "vastro";
export const APP_URL = `${APP_SCHEME}://${APP_HOST}/`;

/**
 * How long the site may take to start answering. Reading the relay legitimately waits many seconds
 * for the first line; the game itself gives up on ordinary requests much sooner.
 */
const SITE_TIMEOUT = 30_000;
/** Above the largest body the site accepts (160 KB), so that the site decides. */
const MAX_BODY = 256 * 1024;
const ROOMS_PATH = /^\/api\/rooms(?:\/[\w-]+)*$/;
/** The same API of a crew on a player's computer, which the page knows only by an opaque id. */
const CREW_PATH = /^\/crew\/([0-9a-f]{16})(\/api\/rooms(?:\/[\w-]+)*)$/;

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' data: blob:",
  "object-src 'none'",
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".webm": "video/webm",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".ktx2": "image/ktx2",
  ".hdr": "image/vnd.radiance",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

function json(status, error) {
  return Response.json({ error }, { status, headers: HEADERS });
}

function plain(status, text) {
  return new Response(text, { status, headers: { ...HEADERS, "Content-Type": MIME[".txt"] } });
}

/** Returns the file inside `root` that a request path names, or null when it points anywhere else. */
export function resolveFile(root, pathname) {
  let name;
  try {
    name = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (name.includes("\0")) return null;
  const base = path.resolve(root);
  const file = path.resolve(base, `.${name.endsWith("/") ? `${name}index.html` : name}`);
  return file.startsWith(base + path.sep) ? file : null;
}

async function serveFile(root, request, url) {
  if (request.method !== "GET" && request.method !== "HEAD") return plain(405, "Method not allowed");
  const file = resolveFile(root, url.pathname);
  if (!file) return plain(400, "Bad path");
  let data;
  try {
    data = await fs.readFile(file);
  } catch {
    return plain(404, "Not found");
  }
  const type = MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream";
  const headers = { ...HEADERS, "Content-Type": type, "Content-Length": String(data.byteLength) };
  if (type === MIME[".html"]) headers["Content-Security-Policy"] = CONTENT_SECURITY_POLICY;
  return new Response(request.method === "HEAD" ? null : data, { headers });
}

/** Cancelling the body of `net.fetch` leaves its request open; only aborting the request ends it. */
function endWithPage(body, stop) {
  if (!body) return null;
  const reader = body.getReader();
  return new ReadableStream({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel: () => stop.abort(),
  });
}

async function forwardToCrew(door, request, path) {
  if (request.method !== "GET" && request.method !== "POST") return json(405, "method_not_allowed");
  if (!door) return json(404, "room_not_found");
  try {
    const body = request.method === "POST" ? Buffer.from(await request.arrayBuffer()) : undefined;
    if (body && body.byteLength > MAX_BODY) return json(413, "too_large");
    return await door.request(request.method, path, body);
  } catch (error) {
    // The message would name another player's address.
    console.warn("crew request failed:", error?.code ?? "no answer");
    return json(502, "network");
  }
}

async function forward(site, fetchSite, timeout, request, url) {
  if (request.method !== "GET" && request.method !== "POST") return json(405, "method_not_allowed");
  const post = request.method === "POST";
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(new Error("the site did not answer in time")), timeout);
  try {
    const body = post ? await request.arrayBuffer() : undefined;
    if (body && body.byteLength > MAX_BODY) return json(413, "too_large");
    const answer = await fetchSite(`${site}${url.pathname}${url.search}`, {
      method: request.method,
      headers: post ? { "Content-Type": "application/json" } : {},
      body,
      credentials: "omit",
      cache: "no-store",
      signal: stop.signal,
    });
    // The relay answers line by line for as long as it lasts, so the body is never collected here.
    const retryAfter = answer.headers.get("retry-after");
    return new Response(endWithPage(answer.body, stop), {
      status: answer.status,
      headers: {
        ...HEADERS,
        "Content-Type": answer.headers.get("content-type") ?? MIME[".json"],
        ...(retryAfter ? { "Retry-After": retryAfter } : {}),
      },
    });
  } catch (error) {
    console.warn("rooms request failed:", error instanceof Error ? error.message : error);
    return json(502, "network");
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Serves the bundled client and passes room requests on to the site or, through the door that
 * `crewDoor` finds by id, to a crew. `fetchSite` is a parameter because Electron's `net.fetch`
 * (system proxy, system certificates) exists only inside Electron.
 */
export function createProtocol({ root, site, fetchSite, crewDoor = () => undefined, timeout = SITE_TIMEOUT }) {
  const inFlight = new Set();
  return {
    async handle(request) {
      const url = new URL(request.url);
      if (url.host !== APP_HOST) return plain(404, "Not found");
      const [, crew, path] = CREW_PATH.exec(url.pathname) ?? [];
      if (!crew && !ROOMS_PATH.test(url.pathname)) return serveFile(root, request, url);
      const answer = crew ? forwardToCrew(crewDoor(crew), request, path) : forward(site, fetchSite, timeout, request, url);
      inFlight.add(answer);
      try {
        return await answer;
      } finally {
        inFlight.delete(answer);
      }
    },
    /**
     * The game says goodbye to its room while the window closes. Quitting at once would drop that
     * request and leave a dead room in everyone's list until it expires.
     */
    async settle(grace, limit) {
      await delay(grace);
      await Promise.race([Promise.allSettled(inFlight), delay(limit)]);
    },
  };
}
