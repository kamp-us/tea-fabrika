// The processes of the local hosts' integration laws. Node runs this file directly, outside Vitest: the build host, or the queue process,
// which can kill itself with no time to do anything after, just before the target branch moves or once it has. Started as root, it can go
// on as another account.
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { NodeServices } from "@effect/platform-node";
import { serve } from "@kalfa/ci/local";
import { processRunner } from "@kalfa/ci/test/local";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { Effect, Layer, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner as Process } from "effect/process";

import { buildOptions, holdBuilds, Place, queueProcess } from "./LocalHosts.ts";

/** The build host without containers: the runner it is given says where a job runs. */
const buildHost = Effect.fnUntraced(function* (place: Place) {
  // First, so a host that waited here works by the file as it is now, and the lock goes last, after the jobs have ended.
  yield* holdBuilds(place);
  const options = yield* buildOptions(place);
  const database = yield* Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(place.builds, { timeout: 5_000 })),
    (db) => Effect.sync(() => db.close()),
  );
  return yield* serve({ ...options, database: fromNodeSqlite(database) });
}, Effect.scoped);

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
  /** Says why a process ends by itself. */
  const saying = <E extends { readonly message: string }, R>(run: Effect.Effect<never, E, R>) =>
    Effect.catch(run, ({ message }) =>
      Effect.sync(() => {
        process.stderr.write(message + "\n");
        process.exit(3);
      }),
    );
  await Effect.runPromise(
    (mode === "builds"
      ? saying(buildHost(place).pipe(Effect.provide(processRunner(place.git))))
      : saying(Effect.scoped(Effect.flatMap(queueProcess(place), (serve) => serve(Effect.void))))
    ).pipe(Effect.provide(killing(kill))),
  );
}
