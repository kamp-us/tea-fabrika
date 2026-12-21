import { Effect, Fiber, Stream } from "effect";
import { ChildProcess } from "effect/process";

import { type Harness, HarnessFailed } from "./values.ts";

/** Each session runs Claude Code in the caller's box, with its existing login. */
export const row = (): Harness => ({
  start: Effect.fnUntraced(function* (folder) {
    const command = ChildProcess.make(
      "npx",
      ["--yes", "@agentclientprotocol/claude-agent-acp@0.109.1"],
      {
        cwd: folder,
        stdin: { stream: "pipe", endOnDone: false },
        stdout: "pipe",
        stderr: "ignore",
      },
    );
    const child = yield* command.pipe(
      Effect.mapError(() => new HarnessFailed({ operation: "start" })),
    );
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
