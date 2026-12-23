// The answering side as a process of its own. Node runs this file directly, outside Vitest. It writes down each call that arrives, and
// answers it unless this start of it is told to hold every call but one.
import { appendFileSync } from "node:fs";

import { listen } from "@kalfa/os/socket";
import { Effect } from "effect";
import { SocketServer } from "effect/socket";

import { sockets } from "./AgentsCalls.ts";
import { sample, serve, type Side } from "./AgentsSocket.test-support.ts";

if (import.meta.main) {
  const [folder, side, log, round, free] = process.argv.slice(2) as [
    string,
    Side,
    string,
    string,
    string?,
  ];
  // The socket is private only when the process that makes it asks for that.
  process.umask(0o077);
  await Effect.runPromise(
    Effect.gen(function* () {
      const given = yield* sample(round);
      yield* serve(side, (name) => {
        appendFileSync(log, name + "\n");
        return free === undefined || name === free
          ? Effect.succeed(given[name].answer)
          : Effect.never;
      });
      process.stdout.write("up\n");
      return yield* Effect.never;
    }).pipe(
      Effect.provideServiceEffect(SocketServer.SocketServer, listen(folder, sockets[side])),
      Effect.scoped,
    ),
  );
}
