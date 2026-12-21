import { Result } from "effect";

import type { RoomDoor } from "./Tree.ts";

/** A room can keep a post while its flow is down. No inbox or process is involved. */
export function roomAt(id: string, door: RoomDoor["Service"]) {
  const stream = "os/rooms/" + id;
  return {
    read: <A>(project: (stream: string) => A) =>
      Result.map(door.check(id, "read"), () => project(stream)),
    write: <A>(keep: (stream: string) => A) =>
      Result.map(door.check(id, "write"), () => keep(stream)),
  };
}
