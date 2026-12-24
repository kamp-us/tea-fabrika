// Runs a bound program as a row of lives on one memory journal, and keeps everything that can be seen of it.
import { Cause, Effect, ErrorReporter, Exit, Layer, Stream } from "effect";

import { memoryText } from "../../src/internal/journal.ts";
import { on, placeIn } from "../../src/laws/support.test-support.ts";

type Runnable = (
  ...args: ReadonlyArray<any>
) => (input: Stream.Stream<any>) => Stream.Stream<any, any, any>;
/** One life: the messages it reads. Each is made only when it is read, so an answer can use a token the life before was handed. */
export type Lives = ReadonlyArray<ReadonlyArray<() => unknown>>;

/** Clock times as 0, and random ids by the order they first appear, so two runs can be compared. */
const steady = (text: string) => {
  const seen = new Map<string, string>();
  return text
    .replaceAll(/(\\*"at\\*":)\d{13}/gu, (_all, key: string) => key + "0")
    .replaceAll(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b(?:[0-9a-f]{32}|[0-9a-f]{16})\b/gu,
      (id) => seen.get(id) ?? (seen.set(id, "id" + (seen.size + 1)), "id" + seen.size),
    );
};

export const words = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isSuccess(exit)
    ? "ok"
    : exit.cause.reasons
        .map((reason) => {
          if (Cause.isFailReason(reason)) return "fail " + told(reason.error);
          return Cause.isDieReason(reason) ? "die " + told(reason.defect) : "interrupt";
        })
        .join("; ");
const told = (error: any): string =>
  error?._tag === "InvalidProgram"
    ? `InvalidProgram ${error.reason} ${error.path.join(".")}`
    : String(error?.message ?? error).split("\n")[0]!;

export const runLives = (
  program: unknown,
  args: ReadonlyArray<unknown>,
  layer: Layer.Layer<never> | Layer.Layer<any>,
  lives: Lives,
  calls: ReadonlyArray<unknown> = [],
) =>
  Effect.gen(function* () {
    const memory = memoryText();
    const stream = "journal/probe";
    const opened = yield* placeIn(memory, stream);
    const shown: Array<unknown> = [];
    const reported: Array<string> = [];
    const exits: Array<string> = [];
    const reporter = ErrorReporter.make(({ cause }) => {
      reported.push(words(Exit.failCause(cause)));
    });
    for (const life of lives) {
      const exit = yield* Stream.fromIterable(life).pipe(
        Stream.map((make) => make()),
        (program as Runnable)(...args),
        Stream.runForEach((output) => Effect.sync(() => shown.push(output))),
        Effect.provide(
          Layer.mergeAll(on(opened), layer as Layer.Layer<never>, ErrorReporter.layer([reporter])),
        ),
        Effect.exit,
      );
      exits.push(words(exit));
    }
    const rows = yield* Effect.promise(() => memory.read(JSON.stringify([stream, "log"]), 0));
    const saved = "entries" in rows ? rows.entries.map((row) => String(row.record)) : [];
    const text = steady(JSON.stringify({ exits, shown, reported, calls, saved }));
    return {
      ...(JSON.parse(text) as {
        exits: string[];
        shown: unknown[];
        reported: string[];
        calls: unknown[];
        saved: string[];
      }),
      text,
    };
  });
