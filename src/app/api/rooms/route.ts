import { checkRate, createRoom, listPublicRooms, parseMeta } from "../../../lib/rooms";
import { clientAddress, readPost, respond, SMALL_BODY } from "./http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET(): Promise<Response> {
  return respond(async () => ({ rooms: await listPublicRooms() }));
}

export function POST(request: Request): Promise<Response> {
  return respond(async () => {
    const input = await readPost(request, SMALL_BODY);
    const meta = parseMeta(input.meta);
    await checkRate("create", clientAddress(request));
    return createRoom(meta);
  });
}
