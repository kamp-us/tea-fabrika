// The processes of the local hosts' integration laws. Node runs this file directly, outside Vitest: the build host, or the queue process,
// which can kill itself with no time to do anything after, just before the target branch moves or once it has. Started as root, it can go
// on as another account.
import { dirname } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { processRunner } from "@kalfa/ci/test/local";
import { Effect, Layer, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner as Process } from "effect/process";

import { buildHost, Place, queueProcess } from "./LocalHosts.ts";

const killing = (when: string) =>
  Layer.effect(
    Process.ChildProcessSpawner,
    Effect.map(Process.ChildProcessSpawner, (real) => {
      const kill = Effect.sync(() => process.kill(process.pid, "SIGKILL"));
      return Process.make(
        Effect.fnUntraced(function* (command) {
          const moves =
            ChildProcess.isStandardCommand(command) &&
            command.args.includes("update-ref") &&
            command.args.includes("refs/heads/main");
          if (moves && when === "before") yield* kill;
          const handle = yield* real.spawn(command);
          return moves && when === "after"
            ? Process.makeHandle({
                ...handle,
                exitCode: Effect.tap(handle.exitCode, () => kill),
                exitStatus: Effect.tap(handle.exitStatus, () => kill),
              })
            : handle;
        }),
      );
    }),
  ).pipe(Layer.provideMerge(NodeServices.layer));

if (import.meta.main) {
  const [mode, at, kill = "never", account] = process.argv.slice(2);
  const place = Schema.decodeUnknownSync(Schema.fromJsonString(Place))(at);
  if (account !== undefined) {
    // Root's home is closed to it.
    process.env.HOME = dirname(place.builds);
    process.setgroups!([]);
    process.setgid!(Number(account));
    process.setuid!(Number(account));
  }
  await Effect.runPromise(
    (mode === "builds"
      ? buildHost(place).pipe(Effect.provide(processRunner(place.git)))
      : queueProcess(place)
    ).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          process.stderr.write(error.message + "\n");
          process.exit(3);
        }),
      ),
      Effect.provide(killing(kill)),
    ),
  );
}
