/**
 * Storage: one append-only journal of text lines per process. Two calls, and each is atomic.
 */
import { Context, Effect, Layer, Schema } from "effect";

export class JournalError extends Schema.TaggedError<JournalError>()("JournalError", {
  reason: Schema.Literals(["conflict", "unavailable"]),
  message: Schema.String,
}) {}

export class Journal extends Context.Service<
  Journal,
  {
    /** Every line of one process, oldest first. */
    readonly read: (process: string) => Effect.Effect<ReadonlyArray<string>, JournalError>;
    /** Adds line number `seq` (1-based). It fails with `conflict` when that line already exists. */
    readonly append: (process: string, seq: number, line: string) => Effect.Effect<void, JournalError>;
  }
>()("lab/ideal/kalfa/Journal") {}

/** The stored bytes of an in-memory journal. Keep the map and drop everything else to model a crash. */
export type MemoryStore = Map<string, Array<string>>;

export const makeMemory = (store: MemoryStore = new Map()): Journal["Service"] =>
  Journal.of({
    read: (process) => Effect.sync(() => [...(store.get(process) ?? [])]),
    append: (process, seq, line) =>
      Effect.suspend(() => {
        const lines = store.get(process) ?? [];
        if (lines.length !== seq - 1)
          return Effect.fail(
            new JournalError({
              reason: "conflict",
              message: `process "${process}" has ${lines.length} lines, so line ${seq} cannot be added. Another copy of this process is writing.`,
            }),
          );
        store.set(process, [...lines, line]);
        return Effect.void;
      }),
  });

export const layerMemory = (store?: MemoryStore): Layer.Layer<Journal> => Layer.sync(Journal, () => makeMemory(store));
