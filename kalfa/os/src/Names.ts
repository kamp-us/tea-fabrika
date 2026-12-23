import type { HumanId } from "@kalfa/identity";
import { Effect } from "effect";

import type { Fabsh } from "./Fabsh.ts";
import type { Rooms } from "./RoomFlow.ts";

/**
 * Whom `@name` means in a room, for every line and post: a step of the room, then the asker's own agent, then a name
 * the installer gave. An agent that is here and cannot be reached stops the search, so its name never reaches
 * somebody else's process.
 */
export const named = (
  options: Pick<Fabsh, "local" | "top">,
  rooms: Pick<Rooms, "local" | "agent" | "publicActor"> | undefined,
  asker: HumanId,
) =>
  Effect.fnUntraced(function* (room: string, name: string) {
    if (rooms) {
      const step = yield* rooms.local(room, name);
      if (step) return step;
      const agent = yield* rooms.agent(asker, name);
      if (agent) return agent === "missing" ? undefined : agent;
    }
    const local = options.local?.(room, name);
    if (local && local.to.room !== room) return;
    const binding = local ?? options.top?.(name);
    if (!binding || (rooms && !(yield* rooms.publicActor(binding.to)))) return;
    return binding;
  });
