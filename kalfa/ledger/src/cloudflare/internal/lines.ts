/**
 * A read's and a list's body on the wire: JSON lines in a byte stream. Workers RPC carries a `ReadableStream` only when it is a byte stream (`type: "bytes"`),
 * with flow control, and Effect's own `Stream.toReadableStream` makes a default stream, so the Ledger object writes its body here. The stub reads it back
 * here, whatever the chunk edges: the text is decoded across chunks and split into lines after.
 */
import { Cause, type Context, Effect, Exit, Pull, Redacted, Scope, Stream } from "effect";

import { BadRow, Unreachable } from "../../Errors.ts";

const encoder = new TextEncoder();

/**
 * `values` as a byte stream of JSON lines, `JSON.stringify(value)` and a newline each, run in `context` as its reader pulls: one pull of the stream for each
 * pull of the reader. A stream that dies errors the byte stream; a reader that cancels interrupts it.
 */
export const byteLines = <A>(
  values: Stream.Stream<A>,
  context: Context.Context<never>,
): ReadableStream<Uint8Array> => {
  const scope = Scope.makeUnsafe();
  const run = Effect.runPromiseExitWith(context);
  const open = () => run(Scope.provide(Stream.toPull(values), scope));
  // The stream's pull, made at the reader's first pull: a body no one reads starts nothing.
  let pulled: ReturnType<typeof open> | undefined;

  return new ReadableStream({
    type: "bytes",
    pull: async (controller) => {
      pulled ??= open();

      const pull = await pulled;

      if (Exit.isFailure(pull)) {
        controller.error(Cause.squash(pull.cause));

        return;
      }

      const exit = await run(pull.value);

      if (Exit.isSuccess(exit)) {
        controller.enqueue(
          encoder.encode(exit.value.map((value) => `${JSON.stringify(value)}\n`).join("")),
        );

        return;
      }

      await run(Scope.close(scope, Exit.void));

      if (Pull.isDoneCause(exit.cause)) {
        controller.close();
      } else {
        controller.error(Cause.squash(exit.cause));
      }
    },
    cancel: () => run(Scope.close(scope, Exit.void)).then(() => undefined),
  });
};

/** A line that is no JSON: the stub fails `BadRow` with it. */
const parsed = (line: string): Effect.Effect<unknown, BadRow> =>
  Effect.try({
    try: (): unknown => JSON.parse(line),
    catch: (error) => new BadRow({ cause: Redacted.make(error) }),
  });

/**
 * A byte stream of JSON lines as the values it holds, in order: the text is decoded across chunk edges, then split into lines. A line that is no JSON fails
 * `BadRow`; a body that breaks fails `Unreachable`, after the lines already read.
 */
export const valuesOf = (
  body: ReadableStream<Uint8Array>,
): Stream.Stream<unknown, BadRow | Unreachable> =>
  Stream.fromReadableStream({
    evaluate: () => body,
    onError: (error) => new Unreachable({ cause: Redacted.make(error) }),
  }).pipe(Stream.decodeText, Stream.splitLines, Stream.mapEffect(parsed));
