/** One command of the container tool, with a limit on its time and, while it is read, on what it prints. */
import { type Duration, Effect, Stream } from "effect";
import { ChildProcess, type ChildProcessSpawner } from "effect/process";

import { Refused } from "../values.ts";

/** A command that ignores the first signal is killed after this. */
export const forceKillAfter = "2 seconds";

/** How much of a command's error output is kept, for a refusal's detail. */
const ERRORS = 500;

interface Limit {
  readonly bytes: number;
  readonly time: Duration.Duration;
}

export interface Ended {
  readonly code: number;
  readonly stdout: Uint8Array;
  readonly stderr: string;
}

export type Run = (
  args: ReadonlyArray<string>,
  options?: { readonly limit?: Limit; readonly stdin?: Stream.Stream<Uint8Array> },
) => Effect.Effect<Ended, Refused>;

export const runner =
  (spawner: ChildProcessSpawner.ChildProcessSpawner["Service"], tool: string, usual: Limit): Run =>
  (args, { limit = usual, stdin } = {}) => {
    const failed = (detail: string) =>
      new Refused({ reason: "failed", detail: `${args[0]}: ${detail}` });
    const broken = () => failed("ended without an answer");
    return Effect.gen(function* () {
      const child = yield* spawner
        .spawn(ChildProcess.make(tool, args, { stdin: stdin ?? "ignore", forceKillAfter }))
        .pipe(
          Effect.mapError(
            ({ reason }) => new Refused({ reason: "missing", detail: `${tool}: ${reason._tag}` }),
          ),
        );
      let size = 0;
      let stderr = "";
      const [code, stdout] = yield* Effect.all(
        [
          child.exitCode.pipe(Effect.mapError(broken)),
          child.stdout.pipe(
            Stream.mapError(broken),
            Stream.mapEffect((chunk) => {
              size += chunk.length;
              return size <= limit.bytes
                ? Effect.succeed(chunk)
                : Effect.fail(failed("printed too much"));
            }),
            Stream.mkUint8Array,
          ),
          child.stderr.pipe(
            Stream.decodeText,
            Stream.mapError(broken),
            Stream.runForEach((text) =>
              Effect.sync(() => {
                stderr = (stderr + text).slice(0, ERRORS);
              }),
            ),
          ),
        ],
        { concurrency: "unbounded" },
      );
      return { code, stdout, stderr: stderr.trim() };
    }).pipe(
      Effect.scoped,
      Effect.timeoutOrElse({
        duration: limit.time,
        orElse: () => Effect.fail(failed("took too long")),
      }),
    );
  };
