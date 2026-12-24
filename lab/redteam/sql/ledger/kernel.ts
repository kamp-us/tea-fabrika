/**
 * A probe, not a product: the sql prototype's step ("the handled mark, every state write and every event, or nothing")
 * on Kalfa's own published Ledger. A handler runs as an ordinary Effect and its writes are staged in memory. The commit
 * is one call to the Ledger, in one of two ways:
 *
 * - `local`: `Ledger.transaction`, one entry per write in a stream of its own. Needs the code to run where the log is.
 * - `remote`: one entry per step, appended with the revision the step read. All a `RemoteLedger` client can do.
 */
import { EntryId, Ledger, type NewEntry, RemoteLedger, Revision, type Transaction } from "@kalfa/ledger";
import { Context, Effect, Option, Result, Schema, Semaphore, Stream } from "effect";

export interface Cell<A> {
  readonly name: string;
  readonly schema: Schema.Codec<A, any>;
  readonly initial: A;
  /** Said by the owner of the state: `history` can be undone, `bookkeeping` never is. */
  readonly kind: "history" | "bookkeeping";
}

/** What a step stages. `before` and `after` are encoded, or null when the cell was never written. */
interface Write {
  readonly cell: string;
  readonly kind: Cell<any>["kind"];
  readonly before: any;
  readonly after: any;
}
interface Said {
  readonly event: string;
  readonly payload: any;
}
interface Staged {
  readonly writes: Array<Write>;
  readonly said: Array<Said>;
}

export class Step extends Context.Service<
  Step,
  {
    readonly get: <A>(cell: Cell<A>) => Effect.Effect<A, unknown>;
    readonly set: <A>(cell: Cell<A>, value: A) => Effect.Effect<void, unknown>;
    readonly say: (event: string, payload: unknown) => Effect.Effect<void>;
    /** Takes back every `history` write of the newest step that has one and was not undone. */
    readonly undo: Effect.Effect<boolean, unknown>;
  }
>()("probe/Step") {}

export type Handlers = Record<string, (payload: any) => Effect.Effect<void, unknown, Step>>;

export interface Process {
  readonly send: (id: string, input: string, payload: unknown) => Effect.Effect<ReadonlyArray<Said>, unknown>;
  readonly get: <A>(cell: Cell<A>) => Effect.Effect<A, unknown>;
  readonly said: Effect.Effect<ReadonlyArray<Said>, unknown>;
}

/** How often a commit found that the log had moved on. The tests read it, to know that copies really met. */
export const conflicts = { count: 0 };

/** One step as the log keeps it. */
interface Kept extends Staged {
  readonly undoes?: number;
}
interface Log {
  /** Everything kept so far, oldest first, and the revision it was read at. */
  readonly read: Effect.Effect<{ readonly steps: ReadonlyArray<{ readonly id: string; readonly kept: Kept }>; readonly at: number }, unknown>;
  /** Keeps the step whole. Answers false when the log moved on since `at`. */
  readonly commit: (id: string, kept: Kept, at: number) => Effect.Effect<boolean, unknown>;
}

const open = (log: Log, handlers: Handlers): Process => {
  const current = (steps: ReadonlyArray<{ readonly kept: Kept }>, name: string): any => {
    for (const { kept } of steps.toReversed()) {
      const write = kept.writes.findLast((each) => each.cell === name);
      if (write !== undefined) return write.after;
    }
    return null;
  };
  const decode = <A>(cell: Cell<A>, value: any) =>
    value === null ? Effect.succeed(cell.initial) : Schema.decodeUnknownEffect(cell.schema)(value);

  // One copy takes one input at a time, as the prototype does. Only another live copy can make a commit fail.
  const turn = Semaphore.makeUnsafe(1);
  const send: Process["send"] = (id, input, payload) => turn.withPermit(step(id, input, payload));
  const step: Process["send"] = (id, input, payload) =>
    Effect.gen(function* () {
      const { steps, at } = yield* log.read;
      const seen = steps.find((step) => step.id === id);
      if (seen !== undefined) return seen.kept.said;
      const staged: Staged = { writes: [], said: [] };
      let undoes: number | undefined;
      const all = () => [...steps, { kept: staged }];
      const put = (cell: string, kind: Write["kind"], after: any) =>
        Effect.sync(() => void staged.writes.push({ cell, kind, before: current(all(), cell), after }));
      yield* handlers[input]!(payload).pipe(
        Effect.provideService(Step, {
          get: (cell) => decode(cell, current(all(), cell.name)),
          set: (cell, value) => Effect.flatMap(Schema.encodeEffect(cell.schema)(value), (after) => put(cell.name, cell.kind, after)),
          say: (event, said) => Effect.sync(() => void staged.said.push({ event, payload: said })),
          undo: Effect.gen(function* () {
            const gone = new Set(steps.map((step) => step.kept.undoes));
            const last = steps.findLastIndex(
              ({ kept }, i) => !gone.has(i) && kept.undoes === undefined && kept.writes.some((write) => write.kind === "history"),
            );
            if (last < 0) return false;
            undoes = last;
            for (const write of steps[last]!.kept.writes.toReversed()) if (write.kind === "history") yield* put(write.cell, "history", write.before);
            return true;
          }),
        }),
      );
      // The log moved on: another copy, or another fiber, took a step. Nothing was kept, so run again on what is there now.
      if (!(yield* log.commit(id, { ...staged, ...(undoes === undefined ? {} : { undoes }) }, at))) {
        conflicts.count += 1;
        return yield* step(id, input, payload);
      }
      return staged.said;
    });
  return {
    send,
    get: (cell) => Effect.flatMap(log.read, ({ steps }) => decode(cell, current(steps, cell.name))),
    said: Effect.map(log.read, ({ steps }) => steps.flatMap(({ kept }) => kept.said)),
  };
};

const zero = Revision.make(0);

/** One entry per step, kept only while the stream's head is where the step read it. */
export const remote = (name: string, handlers: Handlers): Effect.Effect<Process, never, RemoteLedger> =>
  Effect.map(RemoteLedger, (ledger) =>
    open(
      {
        read: Effect.map(Stream.runCollect(ledger.read(name, zero)), (entries) => ({
          steps: Array.from(entries, (entry) => ({ id: entry.id as string, kept: entry.body as unknown as Kept })),
          at: entries.length,
        })),
        commit: (id, kept, at) =>
          ledger.append(name, EntryId.make(id), { type: "Stepped", body: kept as any }, { expectedRevision: Revision.make(at) }).pipe(
            Effect.as(true),
            Effect.catchTag(["RevisionConflict", "IdReused"], () => Effect.succeed(false)),
          ),
      },
      handlers,
    ));

/** Many entries per step, in several streams, kept together by `Ledger.transaction`. */
export const local = (name: string, handlers: Handlers): Effect.Effect<Process, never, Ledger> =>
  Effect.map(Ledger, (ledger) => {
    const every = (tx: Transaction, stream: string) => {
      const entries: Array<{ readonly id: string; readonly body: any }> = [];
      let after = Option.some(zero);
      while (Option.isSome(after)) {
        const page = tx.read(stream, after.value);
        entries.push(...page.entries);
        after = page.next;
      }
      return entries;
    };
    return open(
      {
        read: ledger.transaction((tx) => {
          const steps = every(tx, `${name}/inbox`);
          const writes = every(tx, `${name}/writes`);
          const said = every(tx, `${name}/events`);
          return {
            steps: steps.map((step) => ({
              id: step.id,
              kept: {
                writes: writes.filter((each) => each.body.step === step.id).map((each) => each.body.write),
                said: said.filter((each) => each.body.step === step.id).map((each) => each.body.said),
                ...step.body,
              },
            })),
            at: steps.length,
          };
        }),
        commit: (id, kept, at) =>
          ledger.transaction((tx) => {
            if (tx.head(`${name}/inbox`).revision !== at) return false;
            const add = (stream: string, entry: string, body: NewEntry["body"]) => {
              const placed = tx.append(`${name}/${stream}`, EntryId.make(entry), { type: stream, body });
              if (Result.isFailure(placed)) throw placed.failure;
            };
            add("inbox", id, kept.undoes === undefined ? {} : { undoes: kept.undoes });
            kept.writes.forEach((write, i) => add("writes", `${id}.w${i}`, { step: id, write } as any));
            kept.said.forEach((said, i) => add("events", `${id}.e${i}`, { step: id, said } as any));
            return true;
          }),
      },
      handlers,
    );
  });
