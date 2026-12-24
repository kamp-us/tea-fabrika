/** The prototype's `Process`, with a step that is a draft under a lock and not an `Effect.tx`. */
import { Effect, Latch, Schema, Semaphore, type Scope } from "effect";
import { KeyValueStore, type KeyValueStoreError } from "effect/persistence/KeyValueStore";
import type * as Program from "../../../contenders/tx/kernel/Program.ts";
import { Broken, type Process } from "../../../contenders/tx/kernel/Process.ts";
import * as Cell from "./Cell.ts";
import { Current, type Memory, type Step } from "./internal.ts";

export { Current } from "./internal.ts";
export { Broken, type Event, type Process } from "../../../contenders/tx/kernel/Process.ts";

const Record = Schema.fromJsonString(
  Schema.Struct({
    cells: Schema.Record(Schema.String, Schema.Json),
    gone: Schema.Array(Schema.String),
    events: Schema.Array(Schema.Json),
  }),
);
const encodeRecord = Schema.encodeSync(Record);
const decodeRecord = Schema.decodeUnknownSync(Record);

export const say = <S extends Schema.Top & { readonly make: (input: any) => any }>(
  schema: S,
  input: Parameters<S["make"]>[0],
): Effect.Effect<void, never, Current> =>
  Cell.inStep((step) => {
    step.said = [...step.said, Schema.encodeUnknownSync(Schema.toCodecJson(schema) as any)(schema.make(input)) as Schema.Json];
  });

const handled = Cell.make("kalfa/handled", { schema: Schema.Array(Schema.String), initial: [] });

export const open = <P extends Program.Any>(
  program: P,
  id: string,
): Effect.Effect<Process<P>, KeyValueStoreError, KeyValueStore | Scope.Scope | Program.Services<P>> =>
  Effect.gen(function* () {
    const store = yield* KeyValueStore;
    const services = yield* Effect.context<Program.Services<P>>();
    const memory: Memory = { id, slots: new Map(), schemas: new Map(), events: [], heard: Latch.makeUnsafe() };
    let seq = 0;
    let broken = false;
    const apply = (record: { cells: { [name: string]: Schema.Json }; gone: ReadonlyArray<string>; events: ReadonlyArray<Schema.Json> }) => {
      for (const [name, json] of Object.entries(record.cells)) memory.slots.set(name, { json });
      for (const name of record.gone) memory.slots.delete(name);
      memory.events.push(...record.events);
      seq++;
    };
    for (let text = yield* store.get(`${id}/log/0`); text !== undefined; text = yield* store.get(`${id}/log/${seq}`)) apply(decodeRecord(text));
    const lock = Semaphore.makeUnsafe(1);

    const commit = (step: Step) =>
      Effect.suspend(() => {
        const cells: { [name: string]: Schema.Json } = {};
        const gone: Array<string> = [];
        for (const [name, { json }] of [...step.draft].sort(([x], [y]) => (x < y ? -1 : 1))) {
          if (json === undefined) gone.push(name);
          else cells[name] = json;
        }
        const record = { cells, gone, events: step.said };
        if (step.draft.size + step.said.length === 0) return Effect.void;
        const key = `${id}/log/${seq}`;
        return store.set(key, encodeRecord(record)).pipe(
          Effect.onError(() => store.remove(key).pipe(Effect.catchCause(() => Effect.sync(() => (broken = true))))),
          Effect.andThen(
            Effect.sync(() => {
              apply(record);
              for (const [name, slot] of step.draft) if (slot.json !== undefined) memory.slots.set(name, slot);
              if (step.said.length > 0) {
                memory.heard.openUnsafe();
                memory.heard = Latch.makeUnsafe();
              }
            }),
          ),
        );
      });

    const transact: Process<P>["transact"] = (body) =>
      Effect.gen(function* () {
        const outer = yield* Effect.serviceOption(Current);
        if (outer._tag === "Some" && outer.value.open) {
          return yield* Effect.die(new Error("Process.transact was called inside a transaction or another step"));
        }
        return yield* lock.withPermit(
          Effect.suspend(() => {
            if (broken) return Effect.die(new Broken({ id }));
            const step: Step = { memory, draft: new Map(), said: [], open: true };
            return Effect.uninterruptibleMask((restore) =>
              restore(Effect.provideService(body, Current, step)).pipe(
                Effect.onExit(() => Effect.sync(() => (step.open = false))),
                Effect.tap(() => commit(step)),
              ),
            );
          }),
        );
      }) as any;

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
            const messageId = options.id;
            if ((yield* Cell.get(handled)).includes(messageId)) return;
            yield* Cell.update(handled, (all) => [...all, messageId]);
          }
          yield* receive(input, payload) as any;
        }),
      ) as any;

    const eventsFrom: Process<P>["eventsFrom"] = (index) =>
      Effect.suspend(() =>
        memory.events.length > index
          ? Effect.succeed(memory.events.slice(index).map((event, offset) => ({ index: index + offset, event })))
          : Effect.andThen(memory.heard.await, eventsFrom(index)),
      );

    const process: Process<P> = { id, transact, receive, send, eventsFrom, events: Effect.sync(() => [...memory.events]) };
    if (program.background !== undefined) {
      yield* Effect.forkScoped(Effect.provideContext(program.background(process), services));
    }
    return process;
  });
