import { relayRead } from "../../../../../../lib/relay";
import { parseCode, parseCursor, parsePeerId, parseToken } from "../../../../../../lib/rooms";
import { readPost, respond, respondLines, SMALL_BODY, type CodeContext } from "../../../http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 40;

/** Lines of JSON. With `peerId` the caller is that peer; otherwise the host. */
export function POST(request: Request, context: CodeContext): Promise<Response> {
  return respond(async () => {
    const input = await readPost(request, SMALL_BODY);
    const who = {
      code: parseCode((await context.params).code),
      token: parseToken(input.token),
      peerId: input.peerId === undefined ? undefined : parsePeerId(input.peerId),
      cursor: parseCursor(input.cursor),
    };
    const stop = new AbortController();
    request.signal.addEventListener("abort", () => stop.abort());
    return respondLines(relayRead(who, input.stream === true, stop.signal), () => stop.abort());
  });
}
