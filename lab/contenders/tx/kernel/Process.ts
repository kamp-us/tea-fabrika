/**
 * A Process is one running copy of a program with its own durable cells. A step is one `Effect.tx`. The process adds
 * one thing to the transaction: before the body ends it stores the write set and the events as one record.
 */
import { Data, Effect, Schema, Semaphore, TxRef, type Scope } from "effect";
import { KeyValueStore, type KeyValueStoreError } from "effect/persistence/KeyValueStore";
import * as Cell from "./Cell.ts";
import { Current, type Registry } from "./internal.ts";
import type * as Program from "./Program.ts";

export { Current } from "./internal.ts";

/** What one step stores, in one storage call. */
const Record = Schema.Struct({
  cells: Schema.Record(Schema.String, Schema.Json),
  gone: Schema.Array(Schema.String),
  events: Schema.Array(Schema.Json),
});
type Record = typeof Record.Type;
const RecordJson = Schema.fromJsonString(Record);
const encodeRecord = Schema.encodeSync(RecordJson);
const decodeRecord = Schema.decodeUnknownSync(RecordJson);

/** The process met a storage failure it could not undo. It takes no more steps. Open it again to go on. */
export class Broken extends Data.TaggedError("kalfa/Process/Broken")<{ readonly id: string }> {}

export interface Event {
  readonly index: number;
  readonly event: Schema.Json;
}

export interface Process<P extends Program.Any = Program.Any> {
  readonly id: string;
  /** Runs any Effect as one durable step: all of its cell writes and events, or none. */
  readonly transact: <A, E, R>(
    step: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | KeyValueStoreError, Exclude<R, Current>>;
  /** The body of the step for one input, to compose with more work in one `transact`. */
  readonly receive: <K extends Program.InputName<P>>(
    input: K,
    payload: Program.Payload<P, K>,
  ) => Effect.Effect<void, Program.Error<P> | Schema.SchemaError, Current>;
  /** One input, one step. With an `id`, the same id is handled once, ever. */
  readonly send: <K extends Program.InputName<P>>(
    input: K,
    payload: Program.Payload<P, K>,
    options?: { readonly id?: string },
  ) => Effect.Effect<void, Program.Error<P> | Schema.SchemaError | KeyValueStoreError>;
  /** The events from `index` on. Waits until there is at least one. */
  readonly eventsFrom: (index: number) => Effect.Effect<ReadonlyArray<Event>>;
  /** Every event said so far. */
  readonly events: Effect.Effect<ReadonlyArray<Schema.Json>>;
}

/** Says an event. It is stored with the step's writes, and taken back with them. */
export const say = <S extends Schema.Top & { readonly make: (input: any) => any }>(
  schema: S,
  input: Parameters<S["make"]>[0],
): Effect.Effect<void, never, Current> =>
  Effect.flatMap(Effect.service(Current), (registry) => {
    const event = Schema.encodeUnknownSync(Schema.toCodecJson(schema) as any)(schema.make(input)) as Schema.Json;
    return TxRef.update(registry.outbox, (all) => [...all, event]);
  });

const handled = Cell.make("kalfa/handled", { schema: Schema.Array(Schema.String), initial: [] });

const collect = (registry: Registry) =>
  Effect.gen(function* () {
    const changed = yield* Cell.changes;
    const tx = yield* Effect.Transaction;
    const said = tx.journal.get(registry.outbox);
    const events: ReadonlyArray<Schema.Json> =
      said?.written === true ? said.value.slice(registry.outbox.value.length) : [];
    const cells: { [name: string]: Schema.Json } = {};
    const gone: Array<string> = [];
    // Names in order, so the same step always stores the same bytes.
    for (const change of [...changed].sort((x, y) => (x.name < y.name ? -1 : 1))) {
      if (change.after === undefined) gone.push(change.name);
      else cells[change.name] = change.after;
    }
    const journal = [...tx.journal].filter(([, entry]) => entry.written).map(([ref, entry]) => [ref, entry.value] as const);
    return { record: { cells, gone, events }, journal, empty: changed.length + events.length === 0 };
  });

const load = Effect.fnUntraced(function* (id: string) {
  const store = yield* KeyValueStore;
  const cells = new Map<string, Schema.Json>();
  const events: Array<Schema.Json> = [];
  let seq = 0;
  while (true) {
    const text = yield* store.get(`${id}/log/${seq}`);
    if (text === undefined) break;
    const record = decodeRecord(text);
    for (const [name, value] of Object.entries(record.cells)) cells.set(name, value);
    for (const name of record.gone) cells.delete(name);
    events.push(...record.events);
    seq++;
  }
  return { cells, events, seq };
});

/** Opens a process: reads its records from the store and starts the program's background work in the scope. */
export const open = <P extends Program.Any>(
  program: P,
  id: string,
): Effect.Effect<Process<P>, KeyValueStoreError, KeyValueStore | Scope.Scope | Program.Services<P>> =>
  Effect.gen(function* () {
    const store = yield* KeyValueStore;
    const services = yield* Effect.context<Program.Services<P>>();
    const loaded = yield* load(id);
    const registry: Registry = {
      id,
      cold: TxRef.makeUnsafe<ReadonlyMap<string, Schema.Json>>(loaded.cells),
      hot: new Map(),
      byRef: new Map(),
      outbox: TxRef.makeUnsafe<ReadonlyArray<Schema.Json>>(loaded.events),
    };
    const lock = Semaphore.makeUnsafe(1);
    let seq = loaded.seq;
    let broken = false;

    const transact: Process<P>["transact"] = (step) =>
      Effect.gen(function* () {
        if ((yield* Effect.serviceOption(Effect.Transaction))._tag === "Some") {
          return yield* Effect.die(new Error("Process.transact was called inside a transaction or another step"));
        }
        if (broken) return yield* Effect.die(new Broken({ id }));
        const key = `${id}/log/${seq}`;
        // `staged` is a record that may be in the store while memory has not committed it.
        type Staged = { journal: ReadonlyArray<readonly [TxRef.TxRef<any>, unknown]>; landed: boolean };
        let staged: Staged | undefined;
        const body = Effect.gen(function* () {
          if (staged !== undefined) staged.landed = false; // a rerun: the stored record is from an older attempt
          const result = yield* step;
          const { record, journal, empty } = yield* collect(registry);
          if (empty && staged === undefined) return result;
          const text = encodeRecord(record);
          yield* Effect.uninterruptible(
            Effect.suspend(() => {
              const mine: Staged = { journal, landed: false };
              staged = mine;
              return Effect.tap(store.set(key, text), () => Effect.sync(() => (mine.landed = true)));
            }),
          );
          return result;
        });
        return yield* Effect.uninterruptibleMask((restore) =>
          restore(Effect.tx(body)).pipe(
            Effect.provideService(Current, registry),
            Effect.onExit((exit) => {
              if (staged === undefined) return Effect.void;
              if (exit._tag === "Success") return Effect.sync(() => seq++);
              if (staged.landed) {
                // The record is stored and the transaction did not commit (interrupted after the write).
                // The store is the truth, so memory follows it.
                const { journal } = staged;
                return Effect.tx(Effect.forEach(journal, ([ref, value]) => TxRef.set(ref, value), { discard: true })).pipe(
                  Effect.andThen(Effect.sync(() => seq++)),
                );
              }
              // A record may be stored from an attempt that is not the outcome. Take it out, or stop for good.
              return store.remove(key).pipe(
                Effect.catchCause(() => Effect.sync(() => (broken = true))),
              );
            }),
          ),
        );
      }).pipe(lock.withPermit) as any;

    const receive: Process<P>["receive"] = (input, payload) => {
      const { schema, handler } = program.inputs[input as string]!;
      return Schema.decodeUnknownEffect(schema)(payload).pipe(
        Effect.flatMap((decoded) => handler(decoded)),
        Effect.provideContext(services),
      ) as any;
    };

    const send: Process<P>["send"] = (input, payload, options) =>
      transact(
        Effect.gen(function* () {
          if (options?.id !== undefined) {
            const id = options.id;
            if ((yield* Cell.get(handled)).includes(id)) return;
            yield* Cell.update(handled, (all) => [...all, id]);
          }
          yield* receive(input, payload);
        }),
      );

    const eventsFrom: Process<P>["eventsFrom"] = (index) =>
      Effect.tx(
        Effect.gen(function* () {
          const all = yield* TxRef.get(registry.outbox);
          if (all.length <= index) return yield* Effect.txRetry;
          return all.slice(index).map((event, offset) => ({ index: index + offset, event }));
        }),
      );

    const process: Process<P> = { id, transact, receive, send, eventsFrom, events: TxRef.get(registry.outbox) };
    if (program.background !== undefined) {
      yield* Effect.forkScoped(Effect.provideContext(program.background(process), services));
    }
    return process;
  });
