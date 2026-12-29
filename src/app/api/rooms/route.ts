import { checkRate, createRoom, listPublicRooms, parseArena, parseMeta } from "../../../lib/rooms";
import { clientAddress, readPost, respond, SMALL_BODY } from "./http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET(request: Request): Promise<Response> {
  return respond(async () => {
    const arena = new URL(request.url).searchParams.get("arena");
    return { rooms: await listPublicRooms(arena === null ? undefined : parseArena(arena)) };
  });
}

export function POST(request: Request): Promise<Response> {
  return respond(async () => {
    const input = await readPost(request, SMALL_BODY);
    const meta = parseMeta(input.meta);
    await checkRate("create", clientAddress(request));
    return createRoom(meta);
  });
}
