import { parseOutgoing, parseRelayBody, relaySend } from "../../../../../../lib/relay";
import { HOST, parseCode, parsePeerId, parseToken } from "../../../../../../lib/rooms";
import { readPost, RELAY_BODY, respond, type CodeContext } from "../../../http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** With `peerId` the caller is that peer writing `body` to the host; otherwise the host writing `out` to peers. */
export function POST(request: Request, context: CodeContext): Promise<Response> {
  return respond(async () => {
    const input = await readPost(request, RELAY_BODY);
    const code = parseCode((await context.params).code);
    const token = parseToken(input.token);
    if (input.peerId === undefined) await relaySend(code, token, undefined, parseOutgoing(input.out));
    else await relaySend(code, token, parsePeerId(input.peerId), [[HOST, parseRelayBody(input.body)]]);
    return { ok: true };
  });
}
