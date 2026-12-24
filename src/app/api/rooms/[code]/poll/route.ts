import {
  parseCode,
  parseCursor,
  parseDrop,
  parsePartialMeta,
  parsePeerId,
  parseToken,
  pollAsHost,
  pollAsPeer,
} from "../../../../../lib/rooms";
import { readPost, respond, SMALL_BODY, type CodeContext } from "../../http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** With `peerId` the caller is that peer; otherwise the host, whose poll is also its heartbeat. */
export function POST(request: Request, context: CodeContext): Promise<Response> {
  return respond(async () => {
    const input = await readPost(request, SMALL_BODY);
    const code = parseCode((await context.params).code);
    const token = parseToken(input.token);
    const cursor = parseCursor(input.cursor);
    const messages =
      input.peerId !== undefined
        ? await pollAsPeer({ code, token, cursor, peerId: parsePeerId(input.peerId) })
        : await pollAsHost({
            code,
            token,
            cursor,
            meta: parsePartialMeta(input.meta),
            drop: parseDrop(input.drop),
          });
    return { messages };
  });
}
