import { checkRate, joinRoom, parseCode } from "../../../../../lib/rooms";
import { clientAddress, readPost, respond, SMALL_BODY, type CodeContext } from "../../http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function POST(request: Request, context: CodeContext): Promise<Response> {
  return respond(async () => {
    await readPost(request, SMALL_BODY);
    // Before the code is looked at, so guessing codes is limited too.
    await checkRate("join", clientAddress(request));
    return joinRoom(parseCode((await context.params).code));
  });
}
