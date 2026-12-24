/**
 * A process is one running copy of a program with its own journal. It handles one input at a time. Each handled input
 * is one step and one appended line: the input's id, the write set and the events, all or nothing.
 */
import { Cause, Effect, JsonPatch, PubSub, Schedule, Schema, type Scope, Semaphore, Stream } from "effect";
import { Journal, JournalError } from "./Journal.ts";
import type * as Program from "./Program.ts";
import { Answer, type AnyState, Commit, Line, Origin, Reads, Write, Writes } from "./Step.ts";

export class StateError extends Schema.TaggedError<StateError>()("StateError", {
  state: Schema.String,
  reason: Schema.Literals(["unreadable", "unwritable", "declared-twice"]),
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

/** What any step can fail with, besides the handler's own errors. */
export type StepError = InvalidInput | StateError | JournalError;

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
  readonly commits: (after: number) => Stream.Stream<Commit>;
  /** The last message of `source` this process has handled. */
  readonly position: (source: string) => Effect.Effect<Origin | undefined>;
}
export type Any = Process<any>;

interface Memory {
  lines: number;
  readonly history: Array<Commit>;
  readonly encoded: Map<string, Schema.Json>;
  readonly decoded: Map<string, unknown>;
  readonly seen: Map<string, Commit>;
  readonly cursors: Map<string, Origin>;
  readonly answers: Map<string, Schema.Json>;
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
): Effect.fn.Return<Process<Ins>, JournalError | NewerData, Journal | Program.Services<Ins>> {
  const id = options.id;
  const journal = yield* Journal;
  const context = yield* Effect.context<Program.Services<Ins>>();
  const lock = yield* Semaphore.make(1);
  const committed = yield* PubSub.unbounded<Commit>();
  const declared = new Map<string, AnyState>();
  let memory: Memory | undefined;

  const apply = (into: Memory, line: Commit | Answer) => {
    into.lines = line.seq;
    if (line._tag === "answer") return void into.answers.set(`${line.id}/${line.key}`, line.value);
    into.history.push(line);
    for (const write of line.writes) {
      const after = patched(into.encoded.get(write.state), write.forward);
      if (after === undefined) into.encoded.delete(write.state);
      else into.encoded.set(write.state, after);
      into.decoded.delete(write.state);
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
    return (memory = fresh);
  });

  const append = (into: Memory, line: Commit | Answer) =>
    journal.append(id, line.seq, encodeLine(line)).pipe(
      Effect.tapError(() => Effect.sync(() => (memory = undefined))),
      Effect.tap(() => Effect.sync(() => apply(into, line))),
    );

  /** One name, one declaration. A second, different declaration of a name is a mistake and stops the step. */
  const declare = (state: AnyState): Effect.Effect<never> | undefined => {
    const first = declared.get(state.name);
    if (first === undefined) return void declared.set(state.name, state);
    if (first === state) return undefined;
    return Effect.die(
      new StateError({
        state: state.name,
        reason: "declared-twice",
        message: `two states are named "${state.name}". Declare a state once and share it, give each instance its own name, or use State.family for one state per key.`,
      }),
    );
  };

  const readsOf = (mem: Memory, draft: Map<string, Draft>): Reads["Service"] => {
    const decode = (state: AnyState, encoded: Schema.Json) =>
      Schema.decodeUnknownEffect(json(state.schema))(encoded).pipe(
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
            return drafted.json === undefined ? Effect.succeed(state.initial) : decode(state, drafted.json);
          if (mem.decoded.has(state.name)) return Effect.succeed(mem.decoded.get(state.name));
          const saved = [state.name, ...state.renamedFrom].map((name) => mem.encoded.get(name)).find((each) => each !== undefined);
          if (saved === undefined) return Effect.succeed(state.initial);
          return Effect.tap(decode(state, saved), (value) => Effect.sync(() => mem.decoded.set(state.name, value)));
        }),
    };
  };

  const writesOf = (mem: Memory, draft: Map<string, Draft>, message: string | undefined): Writes["Service"] => ({
    set: (state, value) => Effect.suspend(() => declare(state) ?? Effect.sync(() => void draft.set(state.name, { state, value }))),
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
      writes.push(new Write({ state: name, forward, backward: JsonPatch.get(wrap(after), wrap(before)) as ReadonlyArray<Schema.Json> }));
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

  const step = (name: string, encoded: unknown, meta: { readonly id?: string; readonly from?: Origin }) =>
    Effect.gen(function* () {
      const mem = yield* load;
      const input = program.inputs[name];
      if (input === undefined)
        return yield* new InvalidInput({ input: name, message: `"${program.name}" has no input "${name}"` });
      const again = meta.id === undefined ? undefined : mem.seen.get(meta.id);
      if (again !== undefined) return saidBy(input, again);
      const position = meta.from === undefined ? undefined : mem.cursors.get(meta.from.process);
      if (meta.from !== undefined && position !== undefined && !isAfter(meta.from, position)) return [];

      const draft = new Map<string, Draft>();
      const exit = yield* Effect.gen(function* () {
        const payload = yield* Schema.decodeUnknownEffect(json(input.payload))(encoded).pipe(
          Effect.mapError((error) => new InvalidInput({ input: name, message: error.message })),
        );
        const returned = yield* (input.handler(payload) as Effect.Effect<Program.Said<Program.Event>, unknown, Reads | Writes>).pipe(
          Effect.provideContext(context),
        );
        const said: ReadonlyArray<{ readonly _tag: string }> =
          returned === undefined ? [] : Array.isArray(returned) ? returned : [returned];
        const events: Array<Schema.Json> = [];
        for (const event of said) {
          const says = input.says.find((each) => Schema.is(each)(event));
          if (says === undefined)
            return yield* Effect.die(`input "${name}" of "${program.name}" returned "${event._tag}", which is not in its says`);
          events.push(yield* Effect.orDie(Schema.encodeUnknownEffect(json(says))(event)));
        }
        return { said, events, writes: yield* writeSet(mem, draft) };
      }).pipe(
        Effect.provideService(Reads, readsOf(mem, draft)),
        Effect.provideService(Writes, writesOf(mem, draft, meta.id)),
        typed,
        Effect.exit,
      );
      const base = { seq: mem.lines + 1, version: program.version, input: name, payload: encoded as Schema.Json, ...meta };
      if (exit._tag === "Failure") {
        // A message from a connection that the handler refuses is recorded as handled, so the connection moves on.
        // A defect or an interrupt is not: the message stays with the sender and is delivered again.
        if (meta.from !== undefined && memory !== undefined && Cause.hasFails(exit.cause) && !Cause.hasDies(exit.cause))
          yield* append(mem, new Commit({ ...base, writes: [], events: [], failed: JSON.stringify(Cause.squash(exit.cause)) }));
        return yield* Effect.failCause(exit.cause);
      }
      const commit = new Commit({ ...base, writes: exit.value.writes, events: exit.value.events });
      yield* Effect.uninterruptible(Effect.andThen(append(mem, commit), PubSub.publish(committed, commit)));
      return exit.value.said;
    }).pipe(Semaphore.withPermit(lock));

  yield* load;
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
          const live = yield* PubSub.subscribe(committed);
          const backlog = (memory?.history ?? []).filter((commit) => commit.seq > after);
          const last = backlog.at(-1)?.seq ?? after;
          return Stream.concat(
            Stream.fromIterable(backlog),
            Stream.filter(Stream.fromSubscription(live), (commit) => commit.seq > last),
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
            Effect.catchIf(
              (error) => !(error instanceof JournalError),
              (error) => Effect.logWarning(`"${to.id}" could not take "${input}" from "${from.id}"`, error),
            ),
          );
        },
        { discard: true },
      ),
    );
  }).pipe(Effect.retry(Schedule.spaced("200 millis")), Effect.orDie, Effect.forkScoped, Effect.asVoid);
