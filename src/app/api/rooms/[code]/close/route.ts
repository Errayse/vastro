import { closeRoom, parseCode, parseToken } from "../../../../../lib/rooms";
import { readPost, respond, SMALL_BODY, type CodeContext } from "../../http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function POST(request: Request, context: CodeContext): Promise<Response> {
  return respond(async () => {
    const input = await readPost(request, SMALL_BODY);
    await closeRoom(parseCode((await context.params).code), parseToken(input.token));
    return { ok: true };
  });
}
