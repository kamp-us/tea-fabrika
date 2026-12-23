import { Effect, Fiber, Stream } from "effect";
import { ChildProcess } from "effect/process";

import { type Harness, HarnessFailed } from "./values.ts";

/**
 * Claude Code's adapter, where `../claude/Containerfile` puts it. The version is in the path, so an image with another one
 * starts nothing.
 */
export const command = [
  "/opt/claude-agent-acp/0.109.1/node_modules/.bin/claude-agent-acp",
] as const;

/**
 * Each session runs Claude Code in the caller's box, with its existing login. A setting may name another program in the
 * image, and it is started as it is given. The default is what the image ships.
 */
export const row = ([program, ...args]: readonly [string, ...string[]] = command): Harness => ({
  start: Effect.fnUntraced(function* (folder) {
    const child = yield* ChildProcess.make(program, args, {
      cwd: folder,
      stdin: { stream: "pipe", endOnDone: false },
      stdout: "pipe",
      stderr: "ignore",
    }).pipe(Effect.mapError(() => new HarnessFailed({ operation: "start" })));
    // Node can report a broken pipe after accepting a write. Keep one sink listening
    // between frames and wake the SDK reader even if the child leaves stdout open.
    const { readable, writable: output } = new TransformStream<Uint8Array>();
    const stdin = Stream.fromReadableStream({
      evaluate: () => readable,
      onError: () => new HarnessFailed({ operation: "start" }),
    });
    const writer = yield* Stream.run(stdin, child.stdin).pipe(Effect.forkScoped);
    const stdout = child.stdout.pipe(Stream.interruptWhen(Fiber.join(writer)));
    const input = yield* Stream.toReadableStreamEffect(stdout);
    return { input, output };
  }),
});
