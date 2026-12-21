import { Effect, Stream } from "effect";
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
    const signal = yield* Effect.abortSignal;
    const context = yield* Effect.context<never>();
    const run = Effect.runPromiseWith(context);
    return {
      input: Stream.toReadableStreamWith(child.stdout, context, { signal }),
      // The SDK serializes writes. Wait for each one so a broken pipe rejects its request.
      output: new WritableStream<Uint8Array>({
        write: (bytes) => run(Stream.run(Stream.make(bytes), child.stdin), { signal }),
      }),
    };
  }),
});
