import {
  parseBody,
  parseCode,
  parsePeerId,
  parseToken,
  sendFromHost,
  sendFromPeer,
} from "../../../../../lib/rooms";
import { readPost, respond, SIGNAL_BODY, type CodeContext } from "../../http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** With `peerId` the caller is that peer writing to the host; otherwise the host writing to `to`. */
export function POST(request: Request, context: CodeContext): Promise<Response> {
  return respond(async () => {
    const input = await readPost(request, SIGNAL_BODY);
    const code = parseCode((await context.params).code);
    const token = parseToken(input.token);
    const body = parseBody(input.body);
    if (input.peerId !== undefined) {
      await sendFromPeer(code, parsePeerId(input.peerId), token, body);
    } else {
      await sendFromHost(code, token, parsePeerId(input.to), body);
    }
    return { ok: true };
  });
}
