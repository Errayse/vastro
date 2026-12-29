import type { ListRooms } from "./types";
import { api } from "./signaling";

export { hostRoom } from "./host";
export { joinRoom } from "./client";

export const listRooms: ListRooms = (arena) => api.list(arena);
