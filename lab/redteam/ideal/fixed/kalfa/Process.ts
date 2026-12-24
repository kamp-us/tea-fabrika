/**
 * A process is one running copy of a program with its own journal. It handles one input at a time. Each handled input
 * is one step and one appended line: the input's id, the write set and the events, all or nothing.
 */
import { Cause, Effect, JsonPatch, PubSub, Schedule, Schema, type Scope, Semaphore, Stream } from "effect";
import { Journal, JournalError } from "./Journal.ts";
import type * as Program from "./Program.ts";
import { Answer, type AnyState, Commit, Line, Origin, Overtaken, Reads, Snapshot, Write, Writes } from "./Step.ts";

export class StateError extends Schema.TaggedError<StateError>()("StateError", {
  state: Schema.String,
  reason: Schema.Literals(["unreadable", "unwritable", "declared-twice", "newer-shape", "unknown-data"]),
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
  readonly history: Effect.Effect<ReadonlyArray<Commit>, JournalError | NewerData>;
  /** Every committed step after `after`, then each new one as it commits. */
  readonly commits: (after: number) => Stream.Stream<Commit, JournalError | NewerData>;
  /** The last message of `source` this process has handled. */
  readonly position: (source: string, born?: string, route?: string) => Effect.Effect<Origin | undefined, JournalError | NewerData>;
  /** [F3] The birth mark of this process's journal, or `undefined` before its first line. */
  readonly born: Effect.Effect<string | undefined, JournalError | NewerData>;
  /** [F16] The first step still kept as a line of its own. Steps before it live on only in the snapshot. */
  readonly floor: Effect.Effect<number, JournalError | NewerData>;
}
export type Any = Process<any>;

interface Memory {
  lines: number;
  born: string | undefined;
  floor: number;
  readonly versions: Map<string, number>;
  readonly shapes: Map<string, Array<string>>;
  readonly history: Array<Commit>;
  readonly encoded: Map<string, Schema.Json>;
  readonly seen: Map<string, Commit | undefined>;
  readonly cursors: Map<string, Origin>;
  readonly answers: Map<string, Schema.Json>;
}
type Draft =
  | { readonly state: AnyState; readonly value: unknown }
  | { readonly json: Schema.Json | undefined; readonly version: number; readonly forwardOnly: boolean };

const codecs = new WeakMap<object, Schema.Codec<any, Schema.Json>>();
const json = (schema: Schema.Codec<any, any>): Schema.Codec<any, Schema.Json> => {
  let codec = codecs.get(schema);
  if (codec === undefined) codecs.set(schema, (codec = Schema.toCodecJson(schema) as Schema.Codec<any, Schema.Json>));
  return codec;
};
const wrap = (value: Schema.Json | undefined): Schema.Json => (value === undefined ? {} : { v: value });
const patched = (value: Schema.Json | undefined, patch: ReadonlyArray<Schema.Json>): Schema.Json | undefined =>
  (JsonPatch.apply(patch as JsonPatch.JsonPatch, wrap(value)) as { readonly v?: Schema.Json }).v;
/** [F2, F3] One position for each sender, life of that sender, and wire. */
const cursorOf = (origin: { readonly process: string; readonly born?: string; readonly route?: string }) =>
  JSON.stringify([origin.process, origin.born ?? "", origin.route ?? ""]);
/** [F15] A state's saved shape as text, with names and docs taken out, so only a change of the data itself shows. */
const shapeCache = new WeakMap<object, string>();
const shapeOf = (schema: Schema.Codec<any, any>): string => {
  const cached = shapeCache.get(schema);
  if (cached !== undefined) return cached;
  const document = Schema.toJsonSchemaDocument(json(schema));
  const inline = (node: any, above: ReadonlyArray<string>): any => {
    if (Array.isArray(node)) return node.map((each) => inline(each, above));
    if (typeof node !== "object" || node === null) return node;
    if (typeof node.$ref === "string") {
      const name = node.$ref.slice("#/$defs/".length);
      return above.includes(name) ? { loop: above.length - above.indexOf(name) } : inline((document.definitions as any)[name], [...above, name]);
    }
    return Object.fromEntries(
      Object.keys(node)
        .filter((key) => !["title", "description", "examples", "default"].includes(key) || typeof node[key] === "object" && !Array.isArray(node[key]))
        .sort()
        .map((key) => [key, inline(node[key], above)]),
    );
  };
  const text = JSON.stringify(inline(document.schema, []));
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
  const shape = `${hash.toString(36)}.${text.length.toString(36)}`;
  shapeCache.set(schema, shape);
  return shape;
};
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
  const committed = yield* PubSub.sliding<void>(1); // [F1] a bell and not a carrier: what is delivered is read from the journal
  const appending = yield* Semaphore.make(1);
  const declared = new Map<string, AnyState>();
  let memory: Memory | undefined;
  const checked = new Set<string>();

  const apply = (into: Memory, line: Commit | Answer | Snapshot) => {
    into.lines = line.seq;
    if (line._tag === "snapshot") {
      into.born = line.born;
      into.floor = line.seq + 1;
      for (const [name, value] of Object.entries(line.states)) into.encoded.set(name, value);
      for (const [name, value] of Object.entries(line.versions)) into.versions.set(name, value);
      for (const [name, value] of Object.entries(line.shapes)) into.shapes.set(name, [...value]);
      for (const [name, value] of Object.entries(line.answers)) into.answers.set(name, value);
      for (const cursor of line.cursors) into.cursors.set(cursorOf(cursor), cursor);
      for (const seen of line.seen) into.seen.set(seen, undefined);
      return;
    }
    if (line._tag === "answer") return void into.answers.set(JSON.stringify([line.id, line.key]), line.value);
    if (line.born !== undefined) into.born = line.born;
    for (const [name, shape] of Object.entries(line.shapes ?? {})) into.shapes.set(name, [...(into.shapes.get(name) ?? []), shape]);
    into.history.push(line);
    for (const write of line.writes) {
      const after = patched(into.encoded.get(write.state), write.forward);
      if (after === undefined) into.encoded.delete(write.state);
      else into.encoded.set(write.state, after);
      into.versions.set(write.state, write.now ?? line.seq);
    }
    if (line.id !== undefined) into.seen.set(line.id, line);
    if (line.from !== undefined) into.cursors.set(cursorOf(line.from), line.from);
  };

  /** Reads the journal and folds it. Runs at the start, and again after any failed append. */
  const load = Effect.gen(function* () {
    if (memory !== undefined) return memory;
    const fresh: Memory = {
      lines: 0,
      born: undefined,
      floor: 1,
      versions: new Map(),
      shapes: new Map(),
      history: [],
      encoded: new Map(),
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
      if (line._tag !== "answer" && line.version > program.version)
        return yield* new NewerData({
          process: id,
          saved: line.version,
          running: program.version,
          message: `process "${id}" was saved by version ${line.version} of "${program.name}", and this code is version ${program.version}. Run the newer code.`,
        });
      apply(fresh, line);
    }
    checked.clear();
    return (memory = fresh);
  });
  /** The memory, read again first if a failed append threw it away. */
  const current = Effect.suspend(() => (memory === undefined ? Semaphore.withPermit(lock)(load) : Effect.succeed(memory)));

  const append = (into: Memory, line: Commit | Answer) =>
    journal.append(id, line.seq, encodeLine(line)).pipe(
      Effect.tapError(() => Effect.andThen(Effect.sync(() => (memory = undefined)), PubSub.publish(committed, undefined))),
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

  /**
   * [F15] Is this code fit to touch what is saved? The journal holds every shape each state was saved with, in order, so
   * the code can tell without being told: its own shape is in the list but is not the last one, so newer code has written
   * since. A shape the journal never saw may be newer or older, so the saved value is read and written once in memory: if
   * that would drop something, stop.
   */
  const fits = (mem: Memory, state: AnyState): Effect.Effect<void> =>
    Effect.suspend(() => {
      if (checked.has(state.name)) return Effect.void;
      const shapes = mem.shapes.get(state.name) ?? [];
      const mine = shapeOf(state.schema);
      const refuse = (reason: "newer-shape" | "unknown-data", message: string) =>
        Effect.die(new StateError({ state: state.name, reason, message }));
      if (shapes.includes(mine) && shapes.at(-1) !== mine)
        return refuse("newer-shape", `newer code has changed the shape of state "${state.name}" since this code last wrote it. Run the newer code.`);
      const saved = [state.name, ...state.renamedFrom].map((name) => mem.encoded.get(name)).find((each) => each !== undefined);
      if (saved === undefined || shapes.at(-1) === mine) return Effect.sync(() => void checked.add(state.name));
      return Schema.decodeUnknownEffect(json(state.schema))(saved).pipe(
        Effect.flatMap(Schema.encodeUnknownEffect(json(state.schema))),
        Effect.matchEffect({
          onFailure: () => Effect.void, // the read itself says it better
          onSuccess: (again) => {
            const lost = (JsonPatch.get(saved, again) as ReadonlyArray<{ readonly op: string; readonly path: string }>).find((op) => op.op === "remove");
            return lost === undefined
              ? Effect.sync(() => void checked.add(state.name))
              : refuse("unknown-data", `state "${state.name}" holds something at ${lost.path} that this code does not know and would drop. Is this older code?`);
          },
        }),
      );
    });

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
          const saved = [state.name, ...state.renamedFrom].map((name) => mem.encoded.get(name)).find((each) => each !== undefined);
          if (saved === undefined) return Effect.succeed(state.initial);
          // [F9] Read fresh for each step: a kept value can be changed in place, or be stale after a write under an old name.
          return Effect.andThen(fits(mem, state), decode(state, saved));
        }),
    };
  };

  /** [F8] A step's writes are open only while its handler runs. */
  const writesOf = (mem: Memory, draft: Map<string, Draft>, message: string | undefined, step: { open: boolean }): Writes["Service"] => {
    const asked = new Set<string>();
    const whileOpen = <A, E, R>(effect: () => Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
      Effect.suspend(() => (step.open ? effect() : Effect.die(new Error("this step is over, so nothing can be written in it. A fiber that outlives its step must send an input.")))); 
    return {
      set: (state, value) =>
        whileOpen(() => declare(state) ?? Effect.andThen(fits(mem, state), Effect.sync(() => void draft.set(state.name, { state, value })))),
      patch: (write, direction) =>
        whileOpen(() =>
          Effect.gen(function* () {
            const drafted = draft.get(write.state);
            const overtaken = () =>
              new Overtaken({ state: write.state, message: `state "${write.state}" was written again after that step, so its change cannot be ${direction === "backward" ? "taken back" : "put back"} by itself.` });
            // [F13] A patch names places, not things. It means something only on the exact value it was made from.
            if (drafted !== undefined && "state" in drafted) return yield* overtaken();
            const version = drafted === undefined ? (mem.versions.get(write.state) ?? 0) : drafted.version;
            const [from, to] = direction === "backward" ? [write.now, write.was] : [write.was, write.now];
            if (from !== undefined && from !== version) return yield* overtaken();
            const current = drafted === undefined ? mem.encoded.get(write.state) : drafted.json;
            draft.set(write.state, { json: patched(current, write[direction]), version: to ?? version, forwardOnly: write.forwardOnly ?? false });
          }),
        ),
      once: (key, schema, effect) =>
        whileOpen(() => {
          // [F5]
          if (message === undefined)
            return Effect.die(new Error(`Step.once("${key}") needs a message id to remember the answer by. Send this input with an { id }.`));
          if (asked.has(key)) return Effect.die(new Error(`Step.once was used twice with the key "${key}" in one step. Give each question its own key.`));
          asked.add(key);
          const saved = mem.answers.get(JSON.stringify([message, key]));
          if (saved !== undefined) return Effect.orDie(Schema.decodeUnknownEffect(json(schema))(saved));
          return Effect.tap(effect, (answer) =>
            Schema.encodeUnknownEffect(json(schema))(answer).pipe(
              Effect.flatMap((value) =>
                Semaphore.withPermit(appending)(Effect.suspend(() => append(mem, new Answer({ seq: mem.lines + 1, id: message, key, value })))),
              ),
              Effect.orDie,
              Effect.uninterruptible,
            ),
          );
        }),
    };
  };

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
      const forwardOnly = "state" in drafted ? drafted.state.forwardOnly : drafted.forwardOnly;
      writes.push(
        new Write({
          state: name,
          forward,
          backward: JsonPatch.get(wrap(after), wrap(before)) as ReadonlyArray<Schema.Json>,
          was: mem.versions.get(name) ?? 0,
          now: "state" in drafted ? mem.lines + 1 : drafted.version,
          ...(forwardOnly ? { forwardOnly } : {}),
        }),
      );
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
      if (meta.id !== undefined && mem.seen.has(meta.id)) {
        const again = mem.seen.get(meta.id);
        if (again === undefined) return []; // [F16] handled before the snapshot, and its events are gone
        // [F12] The same id is the same message. A different one under a used id is a mistake of the sender.
        if (again.input !== name || JsonPatch.get(again.payload, encoded as Schema.Json).length > 0)
          return yield* new InvalidInput({ input: name, message: `message id "${meta.id}" was already used for another message` });
        return saidBy(input, again);
      }
      const position = meta.from === undefined ? undefined : mem.cursors.get(cursorOf(meta.from));
      if (meta.from !== undefined && position !== undefined && !isAfter(meta.from, position)) return [];

      const draft = new Map<string, Draft>();
      const open = { open: true };
      // [F5] A message from a connection has an identity too: where it came from.
      const message = meta.id ?? (meta.from === undefined ? undefined : `${cursorOf(meta.from)}#${meta.from.seq}/${meta.from.index}`);
      const exit = yield* Effect.gen(function* () {
        const payload = yield* Schema.decodeUnknownEffect(json(input.payload))(encoded).pipe(
          Effect.mapError((error) => new InvalidInput({ input: name, message: error.message })),
        );
        const returned = yield* (input.handler(payload) as Effect.Effect<Program.Said<Program.Event>, unknown, Reads | Writes>).pipe(
          Effect.provideContext(context),
        );
        open.open = false;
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
        Effect.provideService(Writes, writesOf(mem, draft, message, open)),
        typed,
        Effect.exit,
      );
      open.open = false;
      const base = { seq: mem.lines + 1, version: program.version, input: name, payload: encoded as Schema.Json, ...meta, ...(mem.born === undefined ? { born: crypto.randomUUID() } : {}) };
      if (exit._tag === "Failure") {
        // A message from a connection that the handler refuses is recorded as handled, so the connection moves on.
        // A defect or an interrupt is not: the message stays with the sender and is delivered again.
        if (meta.from !== undefined && memory !== undefined && Cause.hasFails(exit.cause) && !Cause.hasDies(exit.cause) && !isOurs(Cause.squash(exit.cause)))
          yield* append(mem, new Commit({ ...base, writes: [], events: [], failed: JSON.stringify(Cause.squash(exit.cause)) }));
        return yield* Effect.failCause(exit.cause);
      }
      // [F10] A step that changed nothing, said nothing and answers to no id leaves no line.
      if (meta.id === undefined && meta.from === undefined && exit.value.writes.length === 0 && exit.value.events.length === 0) return exit.value.said;
      const shapes = Object.fromEntries(
        [...draft.values()].flatMap((each) => {
          if (!("state" in each)) return [];
          const shape = shapeOf(each.state.schema);
          return mem.shapes.get(each.state.name)?.at(-1) === shape ? [] : [[each.state.name, shape] as const];
        }),
      );
      const commit = new Commit({
        ...base,
        writes: exit.value.writes,
        events: exit.value.events,
        ...(Object.keys(shapes).length === 0 ? {} : { shapes }),
      });
      yield* Effect.uninterruptible(Effect.andThen(append(mem, commit), PubSub.publish(committed, undefined)));
      return exit.value.said;
    }).pipe(Semaphore.withPermit(lock));

  /** [F7] A step cannot be all or nothing with another process, and it would wait for itself for ever. */
  const outside = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.flatMap(Effect.serviceOption(Writes), (inside) =>
      inside._tag === "None"
        ? effect
        : Effect.die(new Error(`a handler sent an input to "${id}". A step cannot take another process along: return an event, and connect it.`)),
    );

  yield* load;
  const send: Record<string, unknown> = {};
  for (const [name, input] of Object.entries(program.inputs))
    send[name] = (payload: unknown, options?: { readonly id?: string }) =>
      Schema.encodeUnknownEffect(json(input.payload))(payload).pipe(
        Effect.mapError((error) => new InvalidInput({ input: name, message: error.message })),
        Effect.flatMap((encoded) => step(name, encoded, options ?? {})),
        outside,
        Effect.withSpan(`${program.name}.${name}`, { attributes: { process: id } }),
      );

  return {
    id,
    program,
    send: send as Process<Ins>["send"],
    deliver: (name, payload, options) => outside(step(name, payload, options ?? {})),
    query: (effect) =>
      load.pipe(
        Effect.catchTag("NewerData", Effect.die),
        Effect.flatMap((mem) => typed(Effect.provideService(effect, Reads, readsOf(mem, new Map())))),
        Semaphore.withPermit(lock),
      ),
    history: Effect.map(current, (mem) => mem.history),
    // [F1] The bell only wakes the reader. What it gets is always every step after its last one, from the journal's fold.
    commits: (after) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const bell = yield* PubSub.subscribe(committed);
          let last = after;
          const fresh = Effect.map(current, (mem) => {
            let from = mem.history.length;
            while (from > 0 && mem.history[from - 1]!.seq > last) from--;
            const steps = mem.history.slice(from);
            last = steps.at(-1)?.seq ?? last;
            return steps;
          });
          return Stream.concat(
            Stream.fromIterableEffect(fresh),
            Stream.flatMap(Stream.fromSubscription(bell), () => Stream.fromIterableEffect(fresh)),
          );
        }),
      ),
    position: (source, born, route) =>
      Effect.map(current, (mem) =>
        born === undefined && route === undefined
          ? [...mem.cursors.values()].filter((each) => each.process === source).reduce<Origin | undefined>((a, b) => (a === undefined || isAfter(b, a) ? b : a), undefined)
          : mem.cursors.get(cursorOf({ process: source, born: born ?? "", route: route ?? "" })),
      ),
    born: Effect.map(current, (mem) => mem.born),
    floor: Effect.map(current, (mem) => mem.floor),
  };
});

/** Errors that say this code or this store is not fit, and nothing about the message: the message must be kept. */
const isOurs = (error: unknown) => error instanceof StateError || error instanceof JournalError || error instanceof NewerData;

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
    const wires = Object.entries(routes as Record<string, string>).map(([event, input]) => `${event}>${input}`);
    const born = yield* from.born;
    const positions = yield* Effect.forEach(wires, (wire) => to.position(from.id, born ?? "", wire));
    const after = Math.min(...positions.map((position) => (position?.seq ?? 1) - 1));
    // [F16] The sender has folded away steps this receiver may not have heard. Say so: it cannot be put right here.
    const floor = yield* from.floor;
    if (after + 1 < floor)
      yield* Effect.logError(`"${to.id}" may have missed events of "${from.id}": it had heard up to step ${after}, and steps before ${floor} are gone`);
    yield* Stream.runForEach(from.commits(after), (commit) =>
      Effect.forEach(
        commit.events,
        (event, index) => {
          const tag = (event as { readonly _tag: string })._tag;
          const input = (routes as Record<string, string | undefined>)[tag];
          if (input === undefined) return Effect.void;
          const deliver = Effect.flatMap(from.born, (life) =>
            to.deliver(input, event, { from: new Origin({ process: from.id, born: life ?? "", route: `${tag}>${input}`, seq: commit.seq, index }) }),
          );
          return deliver.pipe(
            Effect.catchIf(
              (error) => !isOurs(error),
              (error) => Effect.logWarning(`"${to.id}" could not take "${input}" from "${from.id}"`, error),
            ),
          );
        },
        { discard: true },
      ),
    );
  }).pipe(
    // [F4] A defect, a broken build or a broken store keeps the message with the sender, says so, and tries again.
    Effect.catchCause((cause) =>
      Cause.hasInterrupts(cause)
        ? Effect.failCause(cause)
        : Effect.andThen(Effect.logError(`the connection from "${from.id}" to "${to.id}" stopped, and will try the same message again`, cause), Effect.fail("again" as const)),
    ),
    Effect.retry(Schedule.spaced("200 millis")),
    Effect.orDie,
    Effect.forkScoped,
    Effect.asVoid,
  );

/**
 * [F16] Folds all but the last `keep` steps of a journal into one snapshot line. A plain function from lines to lines:
 * the store must swap the old lines for the new ones in one write.
 */
export const compact = Effect.fnUntraced(function* (lines: ReadonlyArray<string>, keep: number) {
  const all = yield* Effect.forEach(lines, (line) => decodeLine(line));
  const cut = Math.max(0, all.length - keep);
  if (cut === 0) return lines;
  const states = new Map<string, Schema.Json>();
  const versions = new Map<string, number>();
  const shapes = new Map<string, Array<string>>();
  const seen = new Set<string>();
  const cursors = new Map<string, Origin>();
  const answers = new Map<string, Schema.Json>();
  let version = 1;
  let born = "";
  for (const line of all.slice(0, cut)) {
    if (line._tag === "answer") {
      answers.set(JSON.stringify([line.id, line.key]), line.value);
      continue;
    }
    version = Math.max(version, line.version);
    born = line.born ?? born;
    if (line._tag === "snapshot") {
      for (const [name, value] of Object.entries(line.states)) states.set(name, value);
      for (const [name, value] of Object.entries(line.versions)) versions.set(name, value);
      for (const [name, value] of Object.entries(line.shapes)) shapes.set(name, [...value]);
      for (const [name, value] of Object.entries(line.answers)) answers.set(name, value);
      for (const cursor of line.cursors) cursors.set(cursorOf(cursor), cursor);
      for (const id of line.seen) seen.add(id);
      continue;
    }
    for (const write of line.writes) {
      const after = patched(states.get(write.state), write.forward);
      if (after === undefined) states.delete(write.state);
      else states.set(write.state, after);
      versions.set(write.state, write.now ?? line.seq);
    }
    for (const [name, shape] of Object.entries(line.shapes ?? {})) shapes.set(name, [...(shapes.get(name) ?? []), shape]);
    if (line.id !== undefined) seen.add(line.id);
    if (line.from !== undefined) cursors.set(cursorOf(line.from), line.from);
  }
  const snapshot = new Snapshot({
    seq: all[cut - 1]!.seq,
    version,
    born,
    states: Object.fromEntries(states),
    versions: Object.fromEntries(versions),
    shapes: Object.fromEntries(shapes),
    seen: [...seen],
    cursors: [...cursors.values()],
    answers: Object.fromEntries(answers),
  });
  return [encodeLine(snapshot), ...lines.slice(cut)];
});
