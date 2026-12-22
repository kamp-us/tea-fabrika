import { NodeRuntime, NodeServices, NodeTerminal } from "@effect/platform-node";
import { Console, Effect, Schema, Terminal } from "effect";
import { Command, Flag } from "effect/cli";

import { ConnectionFailed } from "./ProjectFile.ts";
import { reach, show } from "./RoomSocket.ts";
import { diagnostic } from "./Up.ts";

const stopped =
  "Kalfa isn’t running on this computer. Run kalfa up in its own Terminal tab. [os.stopped]";
/** The person has read why already. Only the exit status is left to say. */
class Closed extends Schema.TaggedError<Closed>()("Closed", {}) {}

/** Opens a room prompt through the receiver that `kalfa up` keeps in this folder. */
const openRoom = Effect.fnUntraced(function* (folder: string, room: string) {
  const asked = { room, folder: process.cwd() };
  const socket = yield* reach(folder);
  const end = socket ? yield* show(socket, asked, Console.error) : "stopped";
  if (end === "stopped") yield* Console.error(stopped);
  if (end !== "ended") return yield* new Closed();
});

export const runRoom = (args: readonly string[], folder: string) => {
  const fabsh = Command.make("fabsh", { room: Flag.String("room") }, ({ room }) =>
    openRoom(folder, room).pipe(
      Effect.tapError((error) =>
        Schema.is(ConnectionFailed)(error)
          ? Console.error(diagnostic(error, "the project"))
          : Effect.void,
      ),
    ),
  );
  const program = Command.runWith(fabsh, { version: "0.0.0" })(args.slice(1)).pipe(
    Effect.provideServiceEffect(
      Terminal.Terminal,
      NodeTerminal.make(() => false),
    ),
    Effect.scoped,
    Effect.provide(NodeServices.layer),
  );
  NodeRuntime.runMain(program, { disableErrorReporting: true });
};
