// ProcessesPs.layer: the Processes service on pgrep and ps. pgrep's exits are read as 0 and 1 listed
// and anything else refused.
// Today's tooling (3427), following fabrika/'s rules (0033).
import { Effect, Layer, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { Listing, Processes } from "./Processes.ts";

export const layer: Layer.Layer<Processes, never, ChildProcessSpawner.ChildProcessSpawner> =
  Layer.effect(
    Processes,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

      /** Runs one short command and reads its stdout and exit code; a command that cannot start is none. */
      const ran = (cmd: string, args: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          const handle = yield* ChildProcess.make(cmd, [...args], { stdin: "ignore" });
          const [out, , code] = yield* Effect.all(
            [
              Stream.mkString(Stream.decodeText(handle.stdout)),
              Stream.runDrain(handle.stderr),
              handle.exitCode,
            ],
            { concurrency: 3 },
          );
          return { out, code: Number(code) };
        }).pipe(
          Effect.scoped,
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.catch(() => Effect.succeed({ out: "", code: -1 })),
        );

      const named = Effect.fn("ProcessesPs.named")(function* (name: string) {
        const found = yield* ran("pgrep", ["-x", name]);

        if (found.code !== 0 && found.code !== 1) {
          return Listing.cases.refused.make({});
        }

        const pids = found.out
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => /^\d+$/.test(line))
          .map(Number);
        return Listing.cases.listed.make({ pids });
      });

      const args = Effect.fn("ProcessesPs.args")(function* (pid: number) {
        const found = yield* ran("ps", ["-o", "args=", "-p", String(pid)]);
        return found.code === 0 ? found.out.trim() : "";
      });

      return Processes.of({ named, args });
    }),
  );
