import { Result } from "effect";

import type { RoomDoor, TreeRefused } from "./Tree.ts";

/** A room can keep a post while its flow is down. No inbox or process is involved. */
export function roomAt(id: string, door: RoomDoor["Service"]) {
  const stream = "os/rooms/" + id;
  return {
    read: <A>(project: (stream: string) => A) =>
      Result.map(door.check(id, "read"), () => project(stream)),
    remove: (
      authorize: (id: string) => Result.Result<void, TreeRefused>,
      erase: (stream: string) => void,
    ) => Result.map(authorize(id), () => erase(stream)),
    write: <A>(keep: (stream: string) => A) =>
      Result.map(door.check(id, "write"), () => keep(stream)),
  };
}
