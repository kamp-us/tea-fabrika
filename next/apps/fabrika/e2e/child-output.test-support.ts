// How a test reads a child process's output, and waits for its last bytes once the child has exited.
// Node reports a child's exit before its pipes are always read to the end, and a process the child
// started can hold a pipe open after it, so the wait for the last bytes is bounded (Go's Cmd.WaitDelay).
import { Array as Arr, Effect, Fiber, Stream } from "effect";

/** A child's output as a reader reads it. */
export interface OutputReader {
  /** Everything read so far. */
  readonly text: Effect.Effect<string>;
  /** Ends once the reader has read the last byte, or failed. Never ends while any process holds the pipe. */
  readonly closed: Effect.Effect<void>;
}

/** Reads `bytes` in a fiber of the scope. `chunks` grows as the reader reads, and `closed` ends with the
 *  reader, once the stream has ended or failed. */
export const readOutput = Effect.fnUntraced(function* <E>(bytes: Stream.Stream<Uint8Array, E>) {
  const chunks: Array<string> = [];
  const reader = yield* Effect.forkScoped(
    Stream.runForEach(Stream.decodeText(bytes), (text) => Effect.sync(() => chunks.push(text))),
  );
  const output: OutputReader & { readonly chunks: ReadonlyArray<string> } = {
    chunks,
    text: Effect.sync(() => Arr.join(chunks, "")),
    closed: Effect.asVoid(Fiber.await(reader)),
  };

  return output;
});

/** How long the wait gives the reader to finish after the child's exit arrives. */
export const OUTPUT_GRACE = "1 second";

/** The child's exit, then its output: once the reader has ended, or OUTPUT_GRACE after the exit,
 *  whichever comes first. A failed exit fails at once, with no wait. */
export const afterExit = <A, E>(exit: Effect.Effect<A, E>, output: OutputReader) =>
  Effect.gen(function* () {
    const ended = yield* exit;
    // The bound starts once the exit has arrived, never before it.
    yield* output.closed.pipe(Effect.timeoutOption(OUTPUT_GRACE));

    return { exit: ended, text: yield* output.text };
  });
