/** Test code only: a computer whose every child is a scripted peer, for the Claude Code row. */
import * as Claude from "@kalfa/agents/claude";
import { Effect, Layer, PlatformError, Sink, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { Agents, type Harness } from "./index.ts";

type Stdin = ChildProcessSpawner.ChildProcessHandle["stdin"];

/** Runs the row with this command, or as it ships. Each spawn starts a fresh scripted peer in the scope the child would receive. */
export const scripted = (
  start: readonly [string, ...string[]] | undefined,
  next: (index: number) => Harness | undefined,
  wrap: (sink: Stdin) => Stdin = (sink) => sink,
) => {
  const commands: ChildProcess.Command[] = [];
  const spawner = ChildProcessSpawner.make(
    Effect.fnUntraced(function* (command) {
      commands.push(command);
      const row = next(commands.length - 1);
      const failure = (cause: unknown) =>
        PlatformError.badArgument({ module: "child", method: "spawn", cause });
      if (!row || !ChildProcess.isStandardCommand(command)) return yield* failure(command);
      const { input, output } = yield* row.start(command.options.cwd ?? "").pipe(
        Effect.provideService(
          ChildProcessSpawner.ChildProcessSpawner,
          ChildProcessSpawner.make(() => Effect.die("unexpected nested spawn")),
        ),
        Effect.orDie,
      );
      const stdout = Stream.fromReadableStream({ evaluate: () => input, onError: failure });
      const stdin = command.options.stdin;
      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(commands.length),
        exitCode: Effect.never,
        exitStatus: Effect.never,
        isRunning: Effect.succeed(true),
        kill: () => Effect.void,
        stdin: wrap(
          Sink.fromWritableStream({
            evaluate: () => output,
            onError: failure,
            closeOnDone:
              typeof stdin !== "object" || !("endOnDone" in stdin) || stdin.endOnDone !== false,
          }),
        ),
        stdout,
        stderr: Stream.empty,
        all: stdout,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void),
      });
    }),
  );
  const layer = Agents.layer({ claude: Claude.row(start) }).pipe(
    Layer.provide(Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner)),
  );
  return { commands, layer, spawner };
};
