/**
 * A process is one running copy of a program with its own journal. It handles one input at a time. Each handled input
 * is one step and one appended line: the input's id, the write set and the events, all or nothing.
 */
import { Cause, Effect, JsonPatch, PubSub, Schedule, Schema, type Scope, Semaphore, Stream } from "effect";
import { Journal, JournalError } from "./Journal.ts";
import type * as Program from "./Program.ts";
import { Accepted, Answer, type AnyState, Commit, Line, Origin, Reads, Write, Writes } from "./Step.ts";

export class StateError extends Schema.TaggedError<StateError>()("StateError", {
  state: Schema.String,
  reason: Schema.Literals(["unreadable", "unwritable", "not-listed", "homeless"]),
  message: Schema.String,
}) {}

export class InvalidInput extends Schema.TaggedError<InvalidInput>()("InvalidInput", {
  input: Schema.String,
  message: Schema.String,
}) {}

export class NewerData extends Schema.TaggedError<NewerData>()("NewerData", {
  process: Schema.String,
  saved: Schema.Int,
  running: Schema.Int,
  message: Schema.String,
}) {}

/** This message was refused before, by a typed error of the handler. The same id gets the same answer and runs nothing. */
export class RefusedBefore extends Schema.TaggedError<RefusedBefore>()("RefusedBefore", {
  input: Schema.String,
  id: Schema.String,
  /** The first refusal, as text. */
  message: Schema.String,
}) {}

/** What any step can fail with, besides the handler's own errors. */
export type StepError = InvalidInput | StateError | JournalError | RefusedBefore;

export interface Process<Ins extends Program.Inputs> {
  readonly id: string;
  readonly program: Program.Program<Ins>;
  /** Typed senders, one per input. Give an `id` and a second send with that id does nothing and returns the same events. */
  readonly send: {
    readonly [K in keyof Ins]: (
      payload: Ins[K]["payload"]["Type"],
      options?: { readonly id?: string },
    ) => Effect.Effect<ReadonlyArray<Program.SaysOf<Ins[K]>["Type"]>, Program.ErrorOf<Ins[K]> | StepError>;
  };
  /** The untyped door: an encoded payload from a connection or another machine. */
  readonly deliver: (
    input: string,
    payload: unknown,
    options?: { readonly id?: string; readonly from?: Origin },
  ) => Effect.Effect<ReadonlyArray<unknown>, unknown>;
  /** Runs read-only code against the saved state. Code that writes does not compile here. */
  readonly query: <A, E>(effect: Effect.Effect<A, E, Reads>) => Effect.Effect<A, E | StateError | JournalError>;
  readonly history: Effect.Effect<ReadonlyArray<Commit>>;
  /** Every committed step after `after`, then each new one as it commits. */
  readonly commits: (after: number) => Stream.Stream<Commit, JournalError | StateError | NewerData>;
  /** The last message of `source` this process has handled. */
  readonly position: (source: string) => Effect.Effect<Origin | undefined>;
}
export type Any = Process<any>;

interface Memory {
  lines: number;
  readonly history: Array<Commit>;
  readonly encoded: Map<string, Schema.Json>;
  /** A decoded value counts only while the saved value it came from is still the saved one. */
  readonly decoded: Map<string, { readonly from: Schema.Json; readonly value: unknown }>;
  readonly seen: Map<string, Commit>;
  readonly cursors: Map<string, Origin>;
  readonly answers: Map<string, Schema.Json>;
  /** Taken and not finished, oldest first. */
  readonly pending: Map<string, Accepted>;
}
type Draft = { readonly state: AnyState; readonly value: unknown } | { readonly json: Schema.Json | undefined };

const codecs = new WeakMap<object, Schema.Codec<any, Schema.Json>>();
const json = (schema: Schema.Codec<any, any>): Schema.Codec<any, Schema.Json> => {
  let codec = codecs.get(schema);
  if (codec === undefined) codecs.set(schema, (codec = Schema.toCodecJson(schema) as Schema.Codec<any, Schema.Json>));
  return codec;
};
const wrap = (value: Schema.Json | undefined): Schema.Json => (value === undefined ? {} : { v: value });
const patched = (value: Schema.Json | undefined, patch: ReadonlyArray<Schema.Json>): Schema.Json | undefined =>
  (JsonPatch.apply(patch as JsonPatch.JsonPatch, wrap(value)) as { readonly v?: Schema.Json }).v;
const isAfter = (a: Origin, b: Origin) => a.seq > b.seq || (a.seq === b.seq && a.index > b.index);
const encodeLine = Schema.encodeSync(Line);
const decodeLine = Schema.decodeUnknownEffect(Line);

export const make = Effect.fnUntraced(function* <const Ins extends Program.Inputs>(
  program: Program.Program<Ins>,
  options: { readonly id: string },
): Effect.fn.Return<Process<Ins>, JournalError | NewerData | StateError, Journal | Program.Services<Ins>> {
  const id = options.id;
  const journal = yield* Journal;
  const context = yield* Effect.context<Program.Services<Ins>>();
  const lock = yield* Semaphore.make(1);
  /** Only wakes the readers of `commits`. What they read is always the history. */
  const bell = yield* PubSub.unbounded<void>();
  let memory: Memory | undefined;
  /** Inputs whose handler died in this life. They wait for a restart, which may bring fixed code. */
  const died = new Set<string>();

  const apply = (into: Memory, line: Commit | Answer | Accepted) => {
    into.lines = line.seq;
    if (line._tag === "answer") return void into.answers.set(`${line.id}/${line.key}`, line.value);
    if (line._tag === "accepted") return void into.pending.set(line.id, line);
    if (line.id !== undefined) into.pending.delete(line.id);
    into.history.push(line);
    for (const write of line.writes) {
      const after = patched(into.encoded.get(write.state), write.forward);
      if (after === undefined) into.encoded.delete(write.state);
      else into.encoded.set(write.state, after);
    }
    if (line.id !== undefined) into.seen.set(line.id, line);
    if (line.from !== undefined) into.cursors.set(line.from.process, line.from);
  };

  /** Reads the journal and folds it. Runs at the start, and again after any failed append. */
  const load = Effect.gen(function* () {
    if (memory !== undefined) return memory;
    const fresh: Memory = {
      lines: 0,
      history: [],
      encoded: new Map(),
      decoded: new Map(),
      seen: new Map(),
      cursors: new Map(),
      answers: new Map(),
      pending: new Map(),
    };
    const lines = yield* journal.read(id);
    for (const [index, text] of lines.entries()) {
      const line = yield* decodeLine(text).pipe(
        Effect.mapError(
          (error) =>
            new JournalError({ reason: "unavailable", message: `line ${index + 1} of "${id}" cannot be read: ${error.message}` }),
        ),
      );
      if (line._tag === "step" && line.version > program.version)
        return yield* new NewerData({
          process: id,
          saved: line.version,
          running: program.version,
          message: `process "${id}" was saved by version ${line.version} of "${program.name}", and this code is version ${program.version}. Run the newer code.`,
        });
      apply(fresh, line);
    }
    const lost = homeless(fresh);
    if (lost !== undefined)
      return yield* new StateError({
        state: lost,
        reason: "homeless",
        message: `process "${id}" has saved a state named "${lost}" and "${program.name}" lists none. If it has a new name, say renamedFrom: ["${lost}"]. If it is gone, say retired: ["${lost}"].`,
      });
    memory = fresh;
    yield* PubSub.publish(bell, undefined);
    return fresh;
  });

  const append = (into: Memory, line: Commit | Answer | Accepted) =>
    journal.append(id, line.seq, encodeLine(line)).pipe(
      Effect.tapError(() => Effect.sync(() => (memory = undefined))),
      Effect.tap(() => Effect.sync(() => apply(into, line))),
    );

  /** A handler may use the states its program lists, and no other. */
  const listed = new Set<unknown>(program.states);
  const declare = (state: AnyState): Effect.Effect<never> | undefined =>
    listed.has(state.family ?? state)
      ? undefined
      : Effect.die(
          new StateError({
            state: state.name,
            reason: "not-listed",
            message: `"${program.name}" uses a state named "${state.name}" that is not in its \`states\`. List it, or the library that keeps it.`,
          }),
        );
  /** Every saved name must have a home in this code: a listed state, an old name of one, or `retired`. */
  const homeless = (mem: Memory) =>
    [...mem.encoded.keys()].find(
      (name) =>
        !program.retired.includes(name) &&
        !program.states.some((state) =>
          [state.name, ...state.renamedFrom].some((known) => ("isFamily" in state ? name.startsWith(`${known}/`) : name === known)),
        ),
    );

  const readsOf = (mem: Memory, draft: Map<string, Draft>): Reads["Service"] => {
    const decode = (state: AnyState, encoded: Schema.Json) =>
      // A field this code does not know is a refusal, not a field to drop at the next write.
      Schema.decodeUnknownEffect(json(state.schema), { onExcessProperty: "error" })(encoded).pipe(
        Effect.mapError(
          (error) =>
            new StateError({
              state: state.name,
              reason: "unreadable",
              message: `the saved value of state "${state.name}" does not fit its schema: ${error.message}`,
            }),
        ),
        Effect.orDie,
      );
    return {
      history: Effect.sync(() => mem.history),
      get: (state) =>
        Effect.suspend(() => {
          const twice = declare(state);
          if (twice !== undefined) return twice;
          const drafted = draft.get(state.name);
          if (drafted !== undefined && "state" in drafted) return Effect.succeed(drafted.value);
          if (drafted !== undefined)
            return drafted.json === undefined ? Effect.succeed(state.defaultValue()) : decode(state, drafted.json);
          const saved = [state.name, ...state.renamedFrom].map((name) => mem.encoded.get(name)).find((each) => each !== undefined);
          if (saved === undefined) return Effect.succeed(state.defaultValue());
          const known = mem.decoded.get(state.name);
          if (known !== undefined && known.from === saved) return Effect.succeed(known.value);
          return Effect.tap(decode(state, saved), (value) => Effect.sync(() => mem.decoded.set(state.name, { from: saved, value })));
        }),
    };
  };

  const writesOf = (mem: Memory, draft: Map<string, Draft>, said: Array<{ readonly _tag: string }>, message: string | undefined): Writes["Service"] => ({
    set: (state, value) => Effect.suspend(() => declare(state) ?? Effect.sync(() => void draft.set(state.name, { state, value }))),
    say: (event) => Effect.sync(() => void said.push(event)),
    patch: (state, patch) =>
      Effect.gen(function* () {
        const drafted = draft.get(state);
        const current =
          drafted === undefined
            ? mem.encoded.get(state)
            : "state" in drafted
              ? yield* Effect.orDie(Schema.encodeUnknownEffect(json(drafted.state.schema))(drafted.value))
              : drafted.json;
        draft.set(state, { json: patched(current, patch) });
      }),
    once: (key, schema, effect) =>
      Effect.suspend(() => {
        if (message === undefined) return effect;
        const saved = mem.answers.get(`${message}/${key}`);
        if (saved !== undefined) return Effect.orDie(Schema.decodeUnknownEffect(json(schema))(saved));
        return Effect.tap(effect, (answer) =>
          Schema.encodeUnknownEffect(json(schema))(answer).pipe(
            Effect.flatMap((value) => append(mem, new Answer({ seq: mem.lines + 1, id: message, key, value }))),
            Effect.orDie,
            Effect.uninterruptible,
          ),
        );
      }),
  });

  /** Turns the draft into a write set: encodes each value and drops the writes that change nothing. */
  const writeSet = Effect.fnUntraced(function* (mem: Memory, draft: Map<string, Draft>) {
    const writes: Array<Write> = [];
    for (const [name, drafted] of draft) {
      const before = mem.encoded.get(name);
      const after =
        "state" in drafted
          ? yield* Schema.encodeUnknownEffect(json(drafted.state.schema))(drafted.value).pipe(
              Effect.mapError(
                (error) =>
                  new StateError({
                    state: name,
                    reason: "unwritable",
                    message: `the new value of state "${name}" does not fit its schema: ${error.message}`,
                  }),
              ),
            )
          : drafted.json;
      const forward = JsonPatch.get(wrap(before), wrap(after)) as ReadonlyArray<Schema.Json>;
      if (forward.length === 0) continue;
      const mark = "state" in drafted && drafted.state.forwardOnly ? ({ forwardOnly: true } as const) : {};
      writes.push(new Write({ state: name, forward, backward: JsonPatch.get(wrap(after), wrap(before)) as ReadonlyArray<Schema.Json>, ...mark }));
    }
    return writes;
  });

  const typed = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E | StateError | JournalError, R> =>
    Effect.catchDefect(effect, (defect) =>
      defect instanceof StateError || defect instanceof JournalError ? Effect.fail(defect) : Effect.die(defect),
    );

  const saidBy = (input: Program.AnyInput, commit: Commit) =>
    commit.events.map((event) => {
      for (const says of input.says) {
        const decoded = Schema.decodeUnknownOption(json(says))(event);
        if (decoded._tag === "Some") return decoded.value;
      }
      return event;
    });

  type Meta = { readonly id?: string; readonly from?: Origin };
  /** What names this message for `Step.once`: the sender's id, or its place in the sender's journal. */
  const messageOf = ({ id, from }: Meta) => id ?? (from && `${from.process}/${from.seq}/${from.index}`);

  /** Takes one input: finishes what was taken before it, stores it if its sender gave an id, then runs it. */
  const step = (name: string, encoded: unknown, meta: Meta) =>
    Effect.gen(function* () {
      const mem = yield* load;
      const input = program.inputs[name];
      if (input === undefined)
        return yield* new InvalidInput({ input: name, message: `"${program.name}" has no input "${name}"` });
      const again = meta.id === undefined ? undefined : (mem.seen.get(meta.id) ?? mem.pending.get(meta.id));
      if (again !== undefined && (again.input !== name || JSON.stringify(again.payload) !== JSON.stringify(encoded)))
        return yield* new InvalidInput({ input: name, message: `the id "${meta.id}" was used before for another message` });
      if (again?._tag === "step" && again.failed !== undefined)
        return yield* new RefusedBefore({ input: name, id: meta.id!, message: again.failed });
      if (again?._tag === "step") return saidBy(input, again);
      const position = meta.from === undefined ? undefined : mem.cursors.get(meta.from.process);
      if (meta.from !== undefined && position !== undefined && !isAfter(meta.from, position)) return [];
      if (meta.id !== undefined && again === undefined)
        yield* Effect.uninterruptible(
          append(mem, new Accepted({ seq: mem.lines + 1, id: meta.id, input: name, payload: encoded as Schema.Json })),
        );
      yield* finishPending(mem, meta.id);
      return yield* attempt(mem, input, name, encoded, meta);
    }).pipe(Semaphore.withPermit(lock));

  /** Runs what was taken and never finished, in the order it came, up to `until`. One that dies again keeps waiting. */
  const finishPending = Effect.fnUntraced(function* (mem: Memory, until?: string) {
    for (const waiting of [...mem.pending.values()]) {
      if (waiting.id === until) return;
      const input = program.inputs[waiting.input];
      if (input === undefined || died.has(waiting.id)) continue;
      yield* Effect.exit(attempt(mem, input, waiting.input, waiting.payload, { id: waiting.id }));
    }
  });

  const attempt = (mem: Memory, input: Program.AnyInput, name: string, encoded: unknown, meta: Meta) =>
    Effect.gen(function* () {
      const draft = new Map<string, Draft>();
      const said: Array<{ readonly _tag: string }> = [];
      const exit = yield* Effect.gen(function* () {
        const payload = yield* Schema.decodeUnknownEffect(json(input.payload))(encoded).pipe(
          Effect.mapError((error) => new InvalidInput({ input: name, message: error.message })),
        );
        yield* (input.handler(payload) as Effect.Effect<void, unknown, Reads | Writes>).pipe(Effect.provideContext(context));
        const events: Array<Schema.Json> = [];
        for (const event of said) {
          const says = input.says.find((each) => Schema.is(each)(event));
          if (says === undefined)
            return yield* Effect.die(`input "${name}" of "${program.name}" said "${event._tag}", which is not in its says`);
          events.push(yield* Effect.orDie(Schema.encodeUnknownEffect(json(says))(event)));
        }
        return { said, events, writes: yield* writeSet(mem, draft) };
      }).pipe(
        Effect.provideService(Reads, readsOf(mem, draft)),
        Effect.provideService(Writes, writesOf(mem, draft, said, messageOf(meta))),
        typed,
        Effect.exit,
      );
      const base = { seq: mem.lines + 1, version: program.version, input: name, payload: encoded as Schema.Json, ...meta };
      if (exit._tag === "Failure") {
        // A message the handler refuses is recorded as handled: its sender, or the connection, gets that answer again.
        // One that dies or is interrupted is not. It stays where it is stored: here, or in the sender's journal.
        const refused = Cause.hasFails(exit.cause) && !Cause.hasDies(exit.cause);
        const ours = Cause.findErrorOption(exit.cause);
        const kernels = ours._tag === "Some" && (ours.value instanceof StateError || ours.value instanceof JournalError);
        if ((meta.from !== undefined || meta.id !== undefined) && memory !== undefined && refused && !kernels)
          yield* append(mem, new Commit({ ...base, writes: [], events: [], failed: JSON.stringify(Cause.squash(exit.cause)) }));
        else if (meta.id !== undefined && !Cause.hasInterruptsOnly(exit.cause)) died.add(meta.id);
        return yield* Effect.failCause(exit.cause);
      }
      const commit = new Commit({ ...base, writes: exit.value.writes, events: exit.value.events });
      // A step that changed nothing, said nothing and has no name leaves nothing to remember, so a timer can be asked often.
      if (commit.writes.length + commit.events.length > 0 || messageOf(meta) !== undefined)
        yield* Effect.uninterruptible(Effect.andThen(append(mem, commit), PubSub.publish(bell, undefined)));
      return exit.value.said;
    });

  yield* Semaphore.withPermit(lock)(Effect.flatMap(load, (mem) => finishPending(mem)));
  const send: Record<string, unknown> = {};
  for (const [name, input] of Object.entries(program.inputs))
    send[name] = (payload: unknown, options?: { readonly id?: string }) =>
      Schema.encodeUnknownEffect(json(input.payload))(payload).pipe(
        Effect.mapError((error) => new InvalidInput({ input: name, message: error.message })),
        Effect.flatMap((encoded) => step(name, encoded, options ?? {})),
        Effect.withSpan(`${program.name}.${name}`, { attributes: { process: id } }),
      );

  return {
    id,
    program,
    send: send as Process<Ins>["send"],
    deliver: (name, payload, options) => step(name, payload, options ?? {}),
    query: (effect) =>
      load.pipe(
        Effect.catchTag("NewerData", Effect.die),
        Effect.flatMap((mem) => typed(Effect.provideService(effect, Reads, readsOf(mem, new Map())))),
        Semaphore.withPermit(lock),
      ),
    history: Effect.sync(() => memory?.history ?? []),
    commits: (after) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const rings = yield* PubSub.subscribe(bell);
          let last = after;
          const news = Effect.map(Semaphore.withPermit(lock)(load), ({ history }) => {
            const fresh = history.filter((commit) => commit.seq > last);
            last = history.at(-1)?.seq ?? last;
            return fresh;
          });
          return Stream.flatMap(
            Stream.concat(Stream.fromEffect(news), Stream.mapEffect(Stream.fromSubscription(rings), () => news)),
            Stream.fromIterable,
          );
        }),
      ),
    position: (source) => Effect.sync(() => memory?.cursors.get(source)),
  };
});

type InputsOf<P> = P extends Process<infer Ins> ? Ins : never;
type EventsOf<P> = Program.SaysOf<InputsOf<P>[keyof InputsOf<P>]>;
/** For each event of the sender, the receiver's inputs whose payload can take it. */
export type Routes<From extends Any, To extends Any> = {
  readonly [E in EventsOf<From> as E["Type"]["_tag"]]?: {
    [K in keyof InputsOf<To>]: E["Encoded"] extends InputsOf<To>[K]["payload"]["Encoded"] ? K : never;
  }[keyof InputsOf<To>];
};

/**
 * Connects events of one process to inputs of another: `connect(notes, brief, { found: "heard" })`.
 * A fiber in the current scope reads the sender's journal after the receiver's saved position and delivers in order.
 * The sender's journal is the outbox, so a receiver that is down misses nothing.
 */
export const connect = <From extends Any, To extends Any>(
  from: From,
  to: To,
  routes: Routes<From, To>,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.gen(function* () {
    const position = yield* to.position(from.id);
    yield* Stream.runForEach(from.commits((position?.seq ?? 1) - 1), (commit) =>
      Effect.forEach(
        commit.events,
        (event, index) => {
          const input = (routes as Record<string, string | undefined>)[(event as { readonly _tag: string })._tag];
          if (input === undefined) return Effect.void;
          return to.deliver(input, event, { from: new Origin({ process: from.id, seq: commit.seq, index }) }).pipe(
            // The receiver refused it, and that is recorded there. Anything else is tried again from the receiver's position.
            Effect.catchIf(
              (error) => !(error instanceof JournalError || error instanceof StateError),
              (error) => Effect.logWarning(`"${to.id}" could not take "${input}" from "${from.id}"`, error),
            ),
          );
        },
        { discard: true },
      ),
    );
  }).pipe(
    Effect.catchDefect((defect) => Effect.fail(defect)),
    Effect.tapError((error) => Effect.logWarning(`the connection from "${from.id}" to "${to.id}" stopped, and starts again`, error)),
    Effect.retry(Schedule.spaced("200 millis")),
    Effect.orDie,
    Effect.forkScoped,
    Effect.asVoid,
  );
