/**
 * What the laws of a run handed to another copy share (ticket 3504, fix round 1): a process spawner that spawns nothing
 * and records the command it was given, a file system that says which bin files are there, a console that keeps what was
 * printed, and the run of `defer` or `route` on them.
 */
import { Effect, FileSystem, Layer, PlatformError, Ref, Schema, Sink, Stream } from "effect";
import { ChildProcessSpawner } from "effect/process";
import type { Command } from "effect/process/ChildProcess";
import { TestConsole } from "effect/testing";

import type { Found } from "./internal/folders.ts";

const Word = Schema.String.check(Schema.isPattern(/^[a-z]{1,6}$/u));

const Folder = Schema.String.check(Schema.isPattern(/^\/[a-z]{2,6}(\/[a-z]{2,6}){0,2}$/u));

/** What the other copy ends with: a code of a process, or a spawn that Node refuses. */
const Ending = Schema.Union([
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 })),
  Schema.Literal("refused"),
]);

/** One deferred run: the folder the other copy is in, whether its bin file is there, the arguments, the folders of the run, and how the other copy ends. */
export const Handoff = Schema.Struct({
  folder: Folder,
  there: Schema.Boolean,
  args: Schema.Array(Word).check(Schema.isMaxLength(4)),
  root: Folder,
  below: Word,
  ending: Ending,
});

export type Handoff = typeof Handoff.Type;

/** The other copy's bin, as a real path. */
export const binOf = (draw: Handoff): string => `${draw.folder}/bin.js`;

export const foundOf = (draw: Handoff): Found => ({
  root: draw.root,
  here: `${draw.root}/${draw.below}`,
  package: draw.root,
});

/** What a run on the stand-ins did. */
interface Ran<A> {
  readonly value: A;
  readonly spawned: ReadonlyArray<Command>;
  readonly stderr: ReadonlyArray<unknown>;
  readonly stdout: ReadonlyArray<unknown>;
}

/** Runs `program` on a spawner that records each command and ends as `ending` says, a file system that holds `there` and a console that keeps what is printed. */
export const run = <A>(
  program: Effect.Effect<A, never, ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem>,
  draw: { readonly there: boolean; readonly ending: typeof Ending.Type },
): Effect.Effect<Ran<A>> =>
  Effect.gen(function* () {
    const calls = yield* Ref.make<ReadonlyArray<Command>>([]);

    const spawner = ChildProcessSpawner.make((command) =>
      Ref.update(calls, (all) => [...all, command]).pipe(
        Effect.andThen(
          draw.ending === "refused"
            ? Effect.fail(
                PlatformError.badArgument({
                  module: "ChildProcess",
                  method: "spawn",
                  description: "no",
                }),
              )
            : Effect.succeed(
                ChildProcessSpawner.makeHandle({
                  pid: ChildProcessSpawner.ProcessId(1),
                  exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(draw.ending)),
                  exitStatus: Effect.succeed({
                    _tag: "Exited",
                    code: ChildProcessSpawner.ExitCode(draw.ending),
                  }),
                  isRunning: Effect.succeed(false),
                  kill: () => Effect.void,
                  stdin: Sink.drain,
                  stdout: Stream.empty,
                  stderr: Stream.empty,
                  all: Stream.empty,
                  getInputFd: () => Sink.drain,
                  getOutputFd: () => Stream.empty,
                  unref: Effect.succeed(Effect.void),
                }),
              ),
        ),
      ),
    );

    const value = yield* program.pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner),
          FileSystem.layerNoop({ exists: () => Effect.succeed(draw.there) }),
        ),
      ),
    );

    return {
      value,
      spawned: yield* Ref.get(calls),
      stderr: yield* TestConsole.errorLines,
      stdout: yield* TestConsole.logLines,
    };
  }).pipe(Effect.provide(TestConsole.layer));
