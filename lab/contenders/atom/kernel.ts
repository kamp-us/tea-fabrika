// The code Kalfa would own in the atom model. Everything else is upstream `effect/reactivity`.
//
// A durable state is an upstream atom with a key (`Atom.serializable`). A step runs against a draft registry. On
// success the kernel writes ONE record (the changed values and the events said) under ONE store key, then puts the
// changes into the live registry in one `Atom.batch`. A failure or an interrupt drops the draft.
import { Data, Effect, Schema, Semaphore, Stream } from "effect";
import type { Scope } from "effect";
import { KeyValueStore } from "effect/persistence";
import { Atom, AtomRegistry, Hydration } from "effect/reactivity";

type Registry = AtomRegistry.AtomRegistry;
const Registry = AtomRegistry.AtomRegistry;

// ---- program -------------------------------------------------------------------------------------------------------

export interface Input<S extends Schema.Top, E, R> {
  readonly schema: S;
  readonly handler: (input: S["Type"]) => Effect.Effect<void, E, R>;
}

export const input = <S extends Schema.Top, E, R>(
  schema: S,
  handler: (input: S["Type"]) => Effect.Effect<void, E, R>,
): Input<S, E, R> => ({ schema, handler });

export interface Program<Events extends Schema.Top, Inputs extends Record<string, Input<any, any, any>>> {
  readonly name: string;
  readonly events: Events;
  readonly inputs: Inputs;
}

export const make = <Events extends Schema.Top, Inputs extends Record<string, Input<any, any, any>>>(
  name: string,
  options: { readonly events: Events; readonly inputs: Inputs },
): Program<Events, Inputs> => ({ name, ...options });

// The events a step said so far. An atom like any other: it lives in the step's draft registry and is dropped with it.
const outbox = Atom.make<ReadonlyArray<unknown>>([]);

export const say = (event: { readonly _tag: string }): Effect.Effect<void, never, Registry> =>
  Atom.update(outbox, (all) => [...all, event]);

// ---- process -------------------------------------------------------------------------------------------------------

/** A saved value that the atom's schema of today cannot read. Upstream would use the atom's default, silently. */
export class StateUnreadable extends Data.TaggedError("StateUnreadable")<{ readonly key: string }> {}

interface StepRecord {
  readonly seq: number;
  readonly id: string | null;
  readonly changes: ReadonlyArray<readonly [key: string, value: unknown]>;
  readonly events: ReadonlyArray<unknown>;
}

export interface Said<Event> {
  readonly seq: number;
  readonly index: number;
  readonly event: Event;
}

export interface StepResult<Event> {
  readonly seq: number;
  readonly events: ReadonlyArray<Event>;
  /** True when this id was already applied: nothing ran, the first answer is given again. */
  readonly duplicate: boolean;
}

type HandlerError<I> = I extends Input<any, infer E, any> ? E : never;
type HandlerNeeds<I> = I extends Input<any, any, infer R> ? Exclude<R, Registry> : never;
export type StepError = KeyValueStore.KeyValueStoreError | StateUnreadable | Schema.SchemaError;

export interface Process<Events extends Schema.Top, Inputs extends Record<string, Input<any, any, any>>> {
  readonly id: string;
  readonly program: Program<Events, Inputs>;
  /** One all-or-nothing step from any Effect that reads and writes atoms. */
  readonly step: <E, R>(
    effect: Effect.Effect<void, E, R>,
    options?: { readonly id?: string | undefined },
  ) => Effect.Effect<StepResult<Events["Type"]>, E | StepError, Exclude<R, Registry>>;
  /** One step from a declared input. */
  readonly send: <Tag extends keyof Inputs & string>(
    tag: Tag,
    payload: Inputs[Tag]["schema"]["Encoded"],
    options?: { readonly id?: string | undefined },
  ) => Effect.Effect<StepResult<Events["Type"]>, HandlerError<Inputs[Tag]> | StepError, HandlerNeeds<Inputs[Tag]>>;
  /** Read side: the committed value of a state or a view. */
  readonly get: <A>(atom: Atom.Atom<A>) => A;
  /** Read side: a state or a view as a stream, for a page. One value per committed step that changed it. */
  readonly changes: <A>(atom: Atom.Atom<A>) => Stream.Stream<A>;
  /** The events of the steps after `afterSeq`, then the live ones. */
  readonly events: (afterSeq?: number) => Stream.Stream<Said<Events["Type"]>>;
  /** How many storage records this process has. */
  readonly seq: () => number;
}

const same = (left: unknown, right: unknown): boolean =>
  left === right || JSON.stringify(left) === JSON.stringify(right);

export const open = Effect.fnUntraced(function* <
  Events extends Schema.Top,
  Inputs extends Record<string, Input<any, any, any>>,
>(
  program: Program<Events, Inputs>,
  id: string,
): Effect.fn.Return<Process<Events, Inputs>, KeyValueStore.KeyValueStoreError, KeyValueStore.KeyValueStore | Scope.Scope> {
  const store = yield* KeyValueStore.KeyValueStore;
  const eventCodec = Schema.toCodecJson(program.events) as unknown as Schema.Codec<unknown, unknown>;
  const encodeEvent = Schema.encodeUnknownEffect(eventCodec);
  const decodeEvent = Schema.decodeUnknownSync(eventCodec);
  const recordKey = (seq: number) => `${program.name}/${id}/step/${seq}`;

  // What memory holds: the fold of the records. All of it is rebuilt from the store on open.
  const values = new Map<string, unknown>();
  const seen = new Map<string, number>();
  const records: Array<StepRecord> = [];
  const apply = (record: StepRecord) => {
    for (const [key, value] of record.changes) values.set(key, value);
    if (record.id !== null) seen.set(record.id, record.seq);
    records.push(record);
  };
  while (true) {
    const raw = yield* store.get(recordKey(records.length + 1));
    if (raw === undefined) break;
    apply(JSON.parse(raw) as StepRecord);
  }

  // The live registry: the committed values, for reading, views and subscriptions. Never handed out for writing.
  const live = AtomRegistry.make();
  yield* Effect.addFinalizer(() => Effect.sync(() => live.dispose()));
  hold(live);
  for (const [key, value] of values) live.setSerializable(key, value);
  const head = Atom.keepAlive(Atom.make(records.length));
  const lock = yield* Semaphore.make(1);

  const commit = (record: StepRecord) =>
    Effect.gen(function* () {
      yield* store.set(recordKey(record.seq), JSON.stringify(record));
      apply(record);
      Atom.batch(() => {
        for (const [key, value] of record.changes) {
          const node = live.getNodes().get(key);
          if (node !== undefined && Atom.isSerializable(node.atom) && Atom.isWritable(node.atom)) {
            live.set(node.atom, node.atom[Atom.SerializableTypeId].decode(value as Schema.Json));
          } else {
            live.setSerializable(key, value);
          }
        }
        live.set(head, record.seq);
      });
    });

  const result = (record: StepRecord, duplicate: boolean): StepResult<Events["Type"]> => ({
    seq: record.seq,
    events: record.events.map((event) => decodeEvent(event)),
    duplicate,
  });

  const step: Process<Events, Inputs>["step"] = (effect, options) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const known = options?.id === undefined ? undefined : seen.get(options.id);
        if (known !== undefined) return result(records[known - 1]!, true);
        const draft = AtomRegistry.make();
        hold(draft);
        for (const [key, value] of values) draft.setSerializable(key, value);
        return yield* Effect.gen(function* () {
          yield* restore(Effect.provideService(effect, Registry, draft));
          const changes: Array<readonly [string, unknown]> = [];
          for (const touched of Hydration.toValues(Hydration.dehydrate(draft))) {
            if (values.has(touched.key) && same(values.get(touched.key), touched.value)) continue;
            if (values.has(touched.key)) {
              const atom = draft.getNodes().get(touched.key)!.atom as Atom.Atom<any> & Atom.Serializable<any>;
              const readable = yield* Effect.try({
                try: () => atom[Atom.SerializableTypeId].decode(values.get(touched.key) as Schema.Json),
                catch: () => new StateUnreadable({ key: touched.key }),
              });
              void readable;
            }
            changes.push([touched.key, touched.value]);
          }
          // Values put back without building their atom (`Hydration.hydrate`, used by Undo).
          for (const [key, value] of draft.preloadedSerializable) {
            if (!values.has(key) || values.get(key) !== value) changes.push([key, value]);
          }
          const events: Array<unknown> = [];
          for (const event of draft.get(outbox)) events.push(yield* encodeEvent(event));
          const record: StepRecord = { seq: records.length + 1, id: options?.id ?? null, changes, events };
          if (changes.length > 0 || events.length > 0 || record.id !== null) yield* commit(record);
          return result(record, false);
        }).pipe(Effect.ensuring(Effect.sync(() => draft.dispose())));
      }),
    ).pipe(Semaphore.withPermit(lock)) as any;

  return {
    id,
    program,
    step,
    send: (tag, payload, options) =>
      Effect.flatMap(Schema.decodeUnknownEffect(program.inputs[tag]!.schema)(payload), (decoded) =>
        step(program.inputs[tag]!.handler(decoded), options),
      ) as any,
    get: (atom) => live.get(atom),
    changes: (atom) => AtomRegistry.toStream(live, atom),
    events: (afterSeq = 0) =>
      Stream.suspend(() => {
        let at = afterSeq;
        return AtomRegistry.toStream(live, head).pipe(
          Stream.flatMap((to) => {
            const out: Array<Said<Events["Type"]>> = [];
            while (at < to) {
              const record = records[at++]!;
              record.events.forEach((event, index) => out.push({ seq: record.seq, index, event: decodeEvent(event) }));
            }
            return Stream.fromIterable(out);
          }),
        );
      }),
    seq: () => records.length,
  };
});

// Upstream removes an atom that nobody observes, at the next tick, and its value goes back to the default. In a page
// that frees memory. On a server it loses a write as soon as a step waits for anything. So the kernel mounts every
// keyed atom and the outbox for as long as the registry lives.
const hold = (registry: Registry): void => {
  registry.onNodeAdded = (node) => {
    if (Atom.isSerializable(node.atom) || node.atom === outbox) registry.mount(node.atom);
  };
};

// ---- connections ---------------------------------------------------------------------------------------------------

const Position = Schema.Struct({ seq: Schema.Int, index: Schema.Int });

/**
 * `from`'s event `event` becomes `to`'s input `input`. A fiber in the caller's scope reads the sender's records and
 * sends each event as one step of the receiver. The position it reached is a durable atom of the receiver, written in
 * the same step as the receiver's own changes, so a message is applied once even across a crash on either side.
 */
export const connect = <
  FromEvents extends Schema.Top,
  ToEvents extends Schema.Top,
  ToInputs extends Record<string, Input<any, any, any>>,
  Tag extends FromEvents["Type"] extends { readonly _tag: infer T } ? T & string : never,
  In extends keyof ToInputs & string,
>(
  from: Process<FromEvents, any>,
  event: Tag,
  to: Process<ToEvents, ToInputs>,
  input: In,
) => {
  const name = `${from.program.name}/${from.id}.${event}->${input}`;
  const cursor = Atom.make({ seq: 0, index: -1 }).pipe(Atom.serializable({ key: `~connect/${name}`, schema: Position }));
  return Effect.suspend(() => {
    const start = to.get(cursor);
    return from.events(Math.max(0, start.seq - 1)).pipe(
      Stream.filter(
        (said) =>
          (said.event as { _tag: string })._tag === event &&
          (said.seq > start.seq || (said.seq === start.seq && said.index > start.index)),
      ),
      Stream.runForEach((said) =>
        to.step(
          Effect.andThen(
            Atom.set(cursor, { seq: said.seq, index: said.index }),
            to.program.inputs[input]!.handler(said.event) as Effect.Effect<void, HandlerError<ToInputs[In]>, Registry>,
          ),
          { id: `${name}#${said.seq}.${said.index}` },
        ),
      ),
    );
  }).pipe(Effect.forkScoped) as Effect.Effect<
    unknown,
    never,
    Scope.Scope | HandlerNeeds<ToInputs[In]>
  >;
};
