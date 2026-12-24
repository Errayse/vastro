import http from "node:http";
import { KEY_HEADER } from "./server.mjs";

const CONNECT_MS = 6000;
/** Longer than a reader without a stream may wait for its first line. */
const ANSWER_MS = 15_000;
/** A run's worth of relay lines stays far below this. */
const MAX_ANSWER = 32 * 1024 * 1024;

const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const JSON_TYPE = "application/json; charset=utf-8";

/** Hands the lines over as they come. The page's cancelling ends the request. */
function passOn(answer) {
  let size = 0;
  let done = false;
  return new ReadableStream({
    start(controller) {
      const finish = (action) => {
        if (!done) action();
        done = true;
      };
      answer.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_ANSWER) {
          answer.destroy(new Error("the answer is too long"));
          return;
        }
        if (!done) controller.enqueue(new Uint8Array(chunk));
      });
      answer.on("end", () => finish(() => controller.close()));
      answer.on("error", (error) => finish(() => controller.error(error)));
      answer.on("close", () => finish(() => controller.error(new Error("the connection was closed"))));
    },
    cancel() {
      done = true;
      answer.destroy();
    },
  });
}

/**
 * The only way from this app to a crew's computer. The address comes from a decoded invite or from
 * discovery and never from the page, the path is checked by the caller, redirects are not followed,
 * and the answer's own headers stay outside.
 */
export function createDoor({ address, port, key }) {
  const agent = new http.Agent({ keepAlive: true, maxSockets: 12, noDelay: true });

  function send(method, path, body) {
    return new Promise((resolve, reject) => {
      const request = http.request({
        agent, host: address, port, method, path,
        headers: { [KEY_HEADER]: key, ...(body ? { "Content-Type": "application/json", "Content-Length": body.byteLength } : {}) },
      });
      const timer = setTimeout(() => request.destroy(new Error("no answer in time")), ANSWER_MS);
      request.on("socket", (socket) => {
        if (!socket.connecting) return;
        const connect = setTimeout(() => request.destroy(new Error("no connection in time")), CONNECT_MS);
        const cancel = () => clearTimeout(connect);
        socket.once("connect", cancel);
        socket.once("close", cancel);
      });
      request.on("response", (answer) => {
        clearTimeout(timer);
        resolve(answer);
      });
      request.on("error", (error) => {
        clearTimeout(timer);
        reject(Object.assign(error, { reused: request.reusedSocket }));
      });
      request.end(body);
    });
  }

  return {
    async request(method, path, body) {
      const read = path.endsWith("/relay/read");
      let answer;
      try {
        answer = await send(method, path, body);
      } catch (error) {
        // A kept connection may be closed by the other side just as it is used again.
        if (error.code !== "ECONNRESET" || !error.reused) throw error;
        answer = await send(method, path, body);
      }
      const { statusCode } = answer;
      if (statusCode !== 200 && (statusCode < 400 || statusCode > 599)) {
        answer.destroy();
        throw new Error("unexpected answer");
      }
      const type = read && statusCode === 200 ? "application/x-ndjson; charset=utf-8" : JSON_TYPE;
      return new Response(passOn(answer), { status: statusCode, headers: { ...HEADERS, "Content-Type": type } });
    },
    close: () => agent.destroy(),
  };
}
