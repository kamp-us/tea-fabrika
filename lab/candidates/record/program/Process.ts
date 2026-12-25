/**
 * A process is one running copy of a program, with its own states. It takes one input at a time. Several live copies
 * of one process are safe: the store refuses the one that is behind, which reads on and takes its step again.
 */
import { Cause, Deferred, Duration, Effect, Exit, Fiber, JsonPatch, Schedule, Schema, Scope, Semaphore, Stream } from "effect";
import { Journal, State, Step, type Store } from "../state/index.ts";
import * as Command from "./Command.ts";
import * as Program from "./Program.ts";

export class InvalidInput extends Schema.TaggedError<InvalidInput>()("InvalidInput", { input: Schema.String, message: Schema.String }) {}
/** This id was used before, for another message. */
export class IdReused extends Schema.TaggedError<IdReused>()("IdReused", { id: Schema.String }) {}
/** An event was kept in a shape that today's program cannot read. */
export class UnreadableEvent extends Schema.TaggedError<UnreadableEvent>()("UnreadableEvent", { event: Schema.Json, message: Schema.String }) {}

/** The host did not allow the step. Nothing of it was kept, and the program had no say in it. */
export class Denied extends Schema.TaggedError<Denied>()("Denied", { reason: Schema.String }) {}

export type SendError = InvalidInput | IdReused | UnreadableEvent | Denied | Journal.StepError;

/** What a step is about to keep, for the host to look at. */
export interface Asked {
  /** The input, or the command whose answer is taken. */
  readonly name: string;
  readonly id: string | undefined;
  readonly events: ReadonlyArray<Schema.Json>;
  /** The outside work it asks for. */
  readonly requests: ReadonlyArray<{ readonly command: string; readonly payload: Schema.Json }>;
}

/** What a process keeps with a step, beside its writes. */
export const Note = Schema.Struct({
  payload: Schema.optionalKey(Schema.Json),
  answer: Schema.optionalKey(Schema.Json),
  events: Schema.optionalKey(Schema.Array(Schema.Json)),
  /** Why a message of a connection was not taken. It is handled all the same, so the connection goes on. */
  refused: Schema.optionalKey(Schema.Json),
});
type Note = typeof Note.Type;

/** One event as it was kept: its place, the input it answers, and the event, or why it cannot be read today. */
export interface Kept<Event> {
  readonly seq: number;
  readonly index: number;
  readonly at: number;
  readonly name: string | undefined;
  readonly event: Event | UnreadableEvent;
}

/** Where a message of a connection comes from. */
export interface Origin {
  readonly process: string;
  readonly born: string;
  /** The event and the input it goes to. The names they had before come after. */
  readonly wires: ReadonlyArray<readonly [event: string, input: string]>;
  readonly seq: number;
  readonly index: number;
}

/** Outside work that was asked for and not answered. */
export interface Requested {
  readonly id: string;
  readonly command: string;
  readonly payload: Schema.Json;
}

export interface Process<P extends Program.Any, in Names extends string = never> {
  readonly id: string;
  readonly program: P;
  readonly journal: Journal.Journal<Names>;
  /**
   * Sends one input and waits for its step. It gives back the events of that step. An `id` names the message: a second
   * one with that id is not handled again, and gets the first one's events.
   */
  readonly send: <const K extends keyof P["inputs"] & string>(
    input: K,
    payload: P["inputs"][K]["Type"],
    options?: { readonly id?: string | undefined },
  ) => Effect.Effect<ReadonlyArray<Program.EventOf<P>>, P["error"]["Type"] | SendError>;
  /** Sends one input, waits also for all the outside work it set off, and gives back every event said on the way. */
  readonly ask: Process<P, Names>["send"];
  /** Runs read-only code on what is saved now. Code that writes does not compile here. */
  readonly query: Journal.Journal<Names>["query"];
  /** Every event after a place, up to now. */
  readonly events: (after?: number) => Stream.Stream<Kept<Program.EventOf<P>>, Store.StoreError>;
  /** Every event after a place, and then each new one. */
  readonly follow: (after?: number) => Stream.Stream<Kept<Program.EventOf<P>>, Store.StoreError>;
  /** The names of the commands that wait for an answer. */
  readonly waiting: Effect.Effect<ReadonlyArray<string>, Journal.StepError>;
  /** What waits, with the id and the payload of each. */
  readonly requests: Effect.Effect<ReadonlyArray<Requested>, Journal.StepError>;
  /**
   * Gives up on one request: it is asked for no more, and its answer is not taken. For work that can never succeed. The
   * outside may have acted already.
   */
  readonly abandon: (request: string) => Effect.Effect<void, Journal.StepError>;
  /** For a connection: the events it has handed over before, by the names they had. */
  readonly heardOf: (from: { readonly process: string; readonly born: string }) => Effect.Effect<ReadonlyArray<string>, Journal.StepError>;
  /** For a connection: keeps that all these wires have passed a place. */
  readonly passed: (wires: ReadonlyArray<Origin>) => Effect.Effect<void, Journal.StepError>;
  /** For a connection: hands over one kept event, once. */
  readonly deliver: (input: string, event: Schema.Json, from: Origin) => Effect.Effect<"taken" | "refused" | "old", Journal.StepError>;
  /** For a connection: the place of the last event it handed over on this wire. */
  readonly heard: (from: Omit<Origin, "seq" | "index">) => Effect.Effect<{ readonly seq: number; readonly index: number } | undefined, Journal.StepError>;
}
export type Any = Process<any>;

export interface Options extends Partial<Journal.Settings> {
  readonly id: string;
  /** How to try again when outside work dies, or when a step cannot take its answer. */
  readonly retry?: Schedule.Schedule<unknown>;
  /**
   * The host's say over each step: a reason refuses it whole. It is asked when the program's code is over, so the
   * program cannot catch it. An input is `Denied`. An answer is held and tried again, until it is allowed.
   */
  readonly permit?: (step: Asked) => string | undefined;
}
/** One second, then twice as long each time, and never more than five minutes. */
export const patience = Schedule.exponential("1 second").pipe(
  Schedule.modifyDelay(({ duration }) => Effect.succeed(Duration.min(duration, Duration.minutes(5)))),
);

const heard = State.family("Kalfa/heard", {
  key: Schema.Tuple([Schema.String, Schema.String, Schema.String, Schema.String]),
  schema: Schema.Struct({ seq: Schema.Int, index: Schema.Int }),
}).annotate(State.ForwardOnly, true);
const wireOf = (from: Omit<Origin, "seq" | "index">) => heard([from.process, from.born, ...from.wires[0]!]);
/** The furthest place of a wire under all its names, so that a new name does not start it over. */
const placeOf = (from: Omit<Origin, "seq" | "index">) =>
  Effect.map(
    Effect.forEach(from.wires, (wire) => State.get(heard([from.process, from.born, ...wire]))),
    (places) => places.reduce((a, b) => (a === undefined || (b !== undefined && (b.seq > a.seq || (b.seq === a.seq && b.index > a.index))) ? b : a), undefined),
  );

/** Strictly first: in a union, the member that knows every field is the one that is meant. */
const decode = (schema: Schema.Codec<any, any>, json: unknown) => {
  const read = Schema.toCodecJson(schema);
  return Effect.catch(Schema.decodeUnknownEffect(read, { onExcessProperty: "error" })(json), () => Schema.decodeUnknownEffect(read)(json)) as Effect.Effect<any, Schema.SchemaError>;
};
const encode = (schema: Schema.Codec<any, any>, value: unknown) => Schema.encodeUnknownEffect(Schema.toCodecJson(schema))(value) as Effect.Effect<Schema.Json, Schema.SchemaError>;
const noteOf = (record: Step.Record): Note => (record.note ?? {}) as Note;

export const make = Effect.fnUntraced(function* <P extends Program.Any, Names extends string, Needs>(
  implementation: Program.Implementation<P, Names, Needs>,
  options: Options,
): Effect.fn.Return<Process<P, Names>, Journal.StepError, Store.Store | Scope.Scope | Needs> {
  const { commands, handlers, program, starts } = implementation;
  const { id, permit, retry = patience, ...settings } = options;
  const context = yield* Effect.context<Needs>();
  const scope = yield* Scope.Scope;
  const tags = new Map(program.events.map((event) => [Program.tagOf(event), event] as const));
  const today = new Map(Object.entries(program.renamedEvents));
  const journal: Journal.Journal<any> = yield* Journal.open(id, {
    states: [...implementation.states, Command.pending, heard],
    retired: implementation.retired,
    renamed: Program.renamedStates(implementation.states, commands, implementation.renamed),
    settings,
  });

  /** Runs a handler, and turns the events it returns into what is kept. */
  const say = Effect.fnUntraced(function* (handler: Effect.Effect<Program.Said<any>, any, any>) {
    const said = yield* handler;
    const events: ReadonlyArray<{ readonly _tag: string }> = Array.isArray(said) ? said : [said];
    const kept = yield* Effect.forEach(events, (event) => {
      const schema = tags.get(event?._tag);
      return schema === undefined
        ? Effect.die(new Error(`"${program.name}" said "${event?._tag}", which is not in its events`))
        : Effect.orDie(encode(schema, event));
    });
    return { events, kept };
  });
  const allowed = Effect.fnUntraced(function* (events: ReadonlyArray<Schema.Json>) {
    if (permit === undefined) return;
    const info = yield* Step.info;
    const requests = (yield* State.entries(Command.pending)).filter(([key]) => key.startsWith(`${info.seq}.`)).map(([, { command, payload }]) => ({ command, payload }));
    const reason = permit({ name: info.name ?? "", id: info.id, events, requests });
    if (reason !== undefined) return yield* new Denied({ reason });
  });
  const handle = Effect.fnUntraced(function* (input: string, payload: Schema.Json) {
    const value = yield* Effect.mapError(decode(program.inputs[input], payload), (error) => new InvalidInput({ input, message: error.message }));
    const said = yield* say(handlers[input]!(value));
    yield* allowed(said.kept);
    return said;
  });

  const read = (stored: Schema.Json): Effect.Effect<any, UnreadableEvent> => {
    const event = { ...(stored as { readonly _tag: string }) };
    event._tag = today.get(event._tag) ?? event._tag;
    const schema = tags.get(event._tag);
    return schema === undefined
      ? Effect.fail(new UnreadableEvent({ event: stored, message: `"${program.name}" has no event "${event._tag}" today` }))
      : Effect.mapError(decode(schema, event), (error) => new UnreadableEvent({ event: stored, message: error.message }));
  };

  const take = Effect.fnUntraced(function* (input: string, payload: unknown, options?: { readonly id?: string | undefined }) {
    if (!Object.hasOwn(program.inputs, input)) return yield* new InvalidInput({ input, message: `"${program.name}" has no input "${input}"` });
    const encoded = yield* Effect.mapError(encode(program.inputs[input], payload), (error) => new InvalidInput({ input, message: error.message }));
    const outcome = yield* journal.commit(
      Effect.map(handle(input, encoded), ({ events, kept }) => ({ value: events, note: { payload: encoded, events: kept }, quiet: kept.length === 0 })),
      { id: options?.id, name: input, root: "self" },
    );
    if (outcome._tag === "kept") return { events: outcome.value, record: outcome.record };
    const { record } = outcome;
    // The first one may be from before a field was added. Today's schema fills it in for both.
    const kept = noteOf(record).payload ?? null;
    const first = yield* Effect.orElseSucceed(Effect.flatMap(decode(program.inputs[input], kept), (value) => encode(program.inputs[input], value)), () => kept);
    const name = program.renamedInputs[record.name ?? ""] ?? record.name;
    if (name !== input || JsonPatch.get(first, encoded).length > 0) return yield* new IdReused({ id: options!.id! });
    return { events: yield* Effect.forEach(noteOf(record).events ?? [], read), record };
  });

  // Outside work: every request that waits is run here, and its answer becomes a step.
  const commandOf = (name: string) => commands.get(name) ?? commands.get(implementation.renamed[name] ?? "");
  const queues = new Map<string, Semaphore.Semaphore>();
  const insist = <A>(what: string, effect: Effect.Effect<A, unknown>) =>
    effect.pipe(
      Effect.catchCause((cause) => Effect.fail(cause)),
      Effect.tapError((cause) => Effect.logError(`process "${id}": ${what}. It is tried again`, cause)),
      Effect.retry({ schedule: retry, while: (cause) => !(Cause.squash(cause) instanceof Journal.Refused) }),
      Effect.catchCause((cause) => Effect.logError(`process "${id}": ${what}, and the process has stopped`, cause)),
    );
  /** Another version asked for this. It waits for code that can do it, and we say so once. */
  const strangers = new Set<string>();
  const stranger = (request: string, what: string) =>
    Effect.suspend(() => {
      if (strangers.has(request)) return Effect.void;
      strangers.add(request);
      return Effect.logError(`process "${id}": step ${request} asked for ${what}. It waits for the version that asked. Is this older code?`);
    });
  const perform = Effect.fnUntraced(function* (request: string, asked: Command.Asked, command: Command.Any) {
    const cell = Command.pending(request);
    const decoded = yield* Effect.exit(decode(command.payload, asked.payload));
    if (Exit.isFailure(decoded)) return yield* stranger(request, `the command "${command.name}" with a payload that this code cannot read`);
    const payload = decoded.value;
    const ask = Effect.gen(function* () {
      const exit = yield* Effect.exit(command.run(payload, { id: `${id}/${journal.born()}/${request}` }).pipe(Effect.provideContext(context as any)) as Effect.Effect<any, any>);
      if (Exit.isSuccess(exit)) return { success: yield* encode(command.success, exit.value) };
      const failure = exit.cause.reasons.find(Cause.isFailReason);
      if (failure === undefined) return yield* Effect.failCause(exit.cause);
      return { failure: yield* encode(command.error, failure.error) };
    });
    const settle = (got: NonNullable<Command.Asked["answer"]>) =>
      journal.commit(
        Effect.gen(function* () {
          // Another copy may have been first. Its answer stands.
          if ((yield* State.get(cell)) === undefined) return { value: undefined };
          yield* State.remove(cell);
          const { kept } = yield* say(
            "success" in got
              ? Effect.flatMap(Effect.orDie(decode(command.success, got.success)), (value) => command.onSuccess(value, payload))
              : Effect.flatMap(Effect.orDie(decode(command.error, got.failure)), (error) => command.onFailure(error, payload)),
          );
          yield* Effect.orDie(allowed(kept));
          return { value: undefined, note: { answer: got, events: kept } };
        }),
        { name: command.name, root: asked.root },
      );
    // The world has answered. If this code cannot take the answer, keep it for the code that can.
    const keep = (got: NonNullable<Command.Asked["answer"]>) =>
      journal.commit(
        Effect.map(State.modify(cell, (now) => [undefined, now === undefined ? now : { ...now, answer: got }]), () => ({ value: undefined })),
        { name: command.name, root: asked.root },
      );
    let queue = queues.get(command.name);
    if (queue === undefined) queues.set(command.name, (queue = Semaphore.makeUnsafe(1)));
    // One at a time, from the question to the end of the answer's step. So an old answer never lands after a newer one.
    // Between two tries of work that died, others go first: one bad request does not hold up the rest.
    const once = Effect.gen(function* () {
      const got = asked.answer ?? (yield* ask);
      yield* insist(
        `the answer of "${command.name}" could not be taken`,
        Effect.tapCause(settle(got), (cause) => (cause.reasons.some(Cause.isDieReason) ? keep(got) : Effect.void)),
      );
    });
    yield* insist(`the command "${command.name}" died (step ${request})`, command.mode === "queue" ? queue.withPermit(once) : once);
  });

  const stopped = yield* Deferred.make<void>();
  yield* Scope.addFinalizer(scope, Deferred.succeed(stopped, undefined));
  const running = new Map<string, Fiber.Fiber<unknown, unknown>>();
  const waitingNow = journal.query(State.entries(Command.pending));
  const look = Effect.gen(function* () {
    const head = journal.head();
    const waiting = new Map(yield* waitingNow);
    for (const [request, fiber] of running) if (!waiting.has(request)) yield* Effect.forkIn(Fiber.interrupt(fiber), scope);
    for (const [request, asked] of waiting) {
      if (running.has(request)) continue;
      const command = commandOf(asked.command);
      if (command === undefined) {
        yield* stranger(request, `the command "${asked.command}", which this code does not have`);
        continue;
      }
      if (strangers.has(request)) continue;
      const work = Effect.onExit(perform(request, asked, command), () => Effect.sync(() => void running.delete(request)));
      running.set(request, yield* Effect.forkIn(work, scope));
    }
    return head;
  });

  // Is there work of an older version that this code cannot do? Then stop before the first step, with nothing changed.
  const old = yield* waitingNow;
  const isRetired = (command: string) => implementation.retired.includes(command);
  for (const [, asked] of old) {
    const refuse = (reason: "unknown" | "unreadable", message: string) => new Journal.Refused({ journal: id, name: asked.command, reason, message });
    if (isRetired(asked.command)) continue;
    const command = commandOf(asked.command);
    if (command === undefined)
      return yield* refuse("unknown", `process "${id}" waits for the command "${asked.command}", and this code does not have it. Was it renamed? Say \`renamed: { "${asked.command}": "<its new name>" }\`. Is it gone on purpose? List it as \`retired\`.`);
    yield* Effect.mapError(decode(command.payload, asked.payload), (error) =>
      refuse("unreadable", `process "${id}" asked for "${asked.command}" with a payload this code cannot read: ${error.message}`));
    const { answer } = asked;
    if (answer !== undefined)
      yield* Effect.mapError("success" in answer ? decode(command.success, answer.success) : decode(command.error, answer.failure), (error) =>
        refuse("unreadable", `process "${id}" holds an answer of "${asked.command}" that this code cannot read: ${error.message}`));
  }
  for (const [[process, , , input]] of yield* journal.query(State.entries(heard)))
    if (!Object.hasOwn(program.inputs, input) && !Object.hasOwn(program.renamedInputs, input) && !program.retired.includes(input))
      return yield* new Journal.Refused({ journal: id, name: input, reason: "unknown", message: `process "${id}" has heard "${process}" on its input "${input}", and "${program.name}" has none of that name today. Was it renamed? Say \`renamedInputs: { "${input}": "<its new name>" }\` on the program, or all that was heard would be heard again. Is it gone on purpose? List it there as \`retired\`.` });
  // What is retired is asked for no more, and what was renamed waits under its new name.
  yield* journal.step(
    Effect.forEach(old, ([request, asked]) => {
      if (isRetired(asked.command)) return State.remove(Command.pending(request));
      const command = commandOf(asked.command)!.name;
      return command === asked.command ? Effect.void : State.update(Command.pending(request), (now) => now && { ...now, command });
    }),
  );
  for (const start of starts)
    yield* journal.commit(Effect.map(Effect.tap(say(start), ({ kept }) => Effect.orDie(allowed(kept))), ({ kept }) => ({ value: undefined, note: { events: kept }, quiet: kept.length === 0 })), { name: "start" });
  if (commands.size > 0)
    yield* look.pipe(
      Effect.catchTag("StoreError", (error) => Effect.as(Effect.logWarning(`process "${id}" could not read its store`, error), journal.head())),
      Effect.flatMap((head) => Effect.race(journal.moved(head), Effect.sleep(settings.poll ?? Journal.defaults.poll))),
      Effect.forever,
      Effect.catchCause((cause) => (Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError(`process "${id}" has stopped`, cause))),
      Effect.forkIn(scope),
    );

  const saidIn = Stream.flatMap((record: Step.Record) =>
    Stream.fromIterableEffect(
      Effect.forEach(noteOf(record).events ?? [], (event, index) =>
        Effect.map(Effect.catch(read(event), Effect.succeed), (event) => ({ seq: record.seq, index, at: record.at, name: record.name, event })),
      ),
    ),
  );

  const process: Process<any, any> = {
    id,
    program,
    journal,
    query: journal.query,
    send: (input, payload, options) => Effect.map(take(input, payload, options), ({ events }) => events) as any,
    ask: (input, payload, options) =>
      Effect.gen(function* () {
        const { events, record } = yield* take(input, payload, options);
        if (record === undefined) return events;
        const answered = Effect.gen(function* () {
          for (;;) {
            const head = journal.head();
            if (!(yield* waitingNow).some(([, asked]) => asked.root === record.seq)) return;
            yield* journal.moved(head);
          }
        });
        // When the process stops, nobody is left to wait for.
        yield* Effect.raceFirst(answered, Effect.andThen(Deferred.await(stopped), Effect.interrupt));
        const line = yield* Stream.runCollect(journal.records(record.seq - 1));
        return yield* Effect.forEach(line.filter((each) => each.root === record.seq).flatMap((each) => noteOf(each).events ?? []), read);
      }) as any,
    events: (after) => saidIn(journal.records(after)),
    follow: (after) => saidIn(journal.follow(after)),
    waiting: Effect.map(waitingNow, (all) => all.map(([, asked]) => asked.command)),
    requests: Effect.map(waitingNow, (all) => all.map(([id, { command, payload }]) => ({ id, command, payload }))),
    abandon: (request) => Effect.asVoid(journal.commit(Effect.map(State.remove(Command.pending(request)), () => ({ value: undefined })), { name: "abandon" })),
    heardOf: (from) =>
      journal.query(Effect.map(State.entries(heard), (all) => [...new Set(all.filter(([[process, born]]) => process === from.process && born === from.born).map(([[, , event]]) => event))])),
    passed: (all) =>
      journal.step(
        Effect.forEach(
          all,
          (from) => Effect.flatMap(placeOf(from), (last) => (last !== undefined && last.seq >= from.seq ? Effect.void : State.set(wireOf(from), { seq: from.seq, index: from.index }))),
          { discard: true },
        ),
      ),
    heard: (from) => journal.query(placeOf(from)),
    deliver: (input, event, from) =>
      Effect.map(
        journal.commit(
          Effect.gen(function* () {
            const last = yield* placeOf(from);
            if (last !== undefined && (last.seq > from.seq || (last.seq === from.seq && last.index >= from.index))) return { value: "old" as const };
            yield* State.set(wireOf(from), { seq: from.seq, index: from.index });
            const result = yield* Effect.result(Step.attempt(handle(input, event)));
            if (result._tag === "Success") return { value: "taken" as const, note: { payload: event, events: result.success.kept } };
            const error = result.failure as { readonly _tag?: string; readonly message?: string };
            const refused = error instanceof InvalidInput ? { _tag: error._tag, message: error.message } : error instanceof Denied ? { _tag: error._tag, reason: error.reason } : yield* Effect.orDie(encode(program.error, error));
            return { value: "refused" as const, note: { payload: event, refused } };
          }),
          { name: input, root: "self" },
        ),
        (outcome) => (outcome as { readonly value: "taken" | "refused" | "old" }).value,
      ),
  };
  return process;
});
