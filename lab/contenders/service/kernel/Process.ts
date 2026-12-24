/** A process: one running copy of a program, with its own log. It takes one input at a time, and each is one step. */
import { Cause, Context, Deferred, Effect, Exit, Option, Queue, Schema, type Scope } from "effect";

import { Buffer, json, StepBuffer } from "./internal/buffer.ts";
import * as Records from "./internal/records.ts";
import type * as Program from "./Program.ts";
import type * as State from "./State.ts";
import { Store, type StoreError } from "./Store.ts";

/** The process stopped: a step died or was interrupted, or the store failed. Its pending inputs wait for a restart. */
export class Down extends Schema.TaggedError<Down>()("Down", { cause: Schema.Defect() }) {}

/** An input the program does not take, or a payload that does not fit the input's schema. It is consumed. */
export class Refused extends Schema.TaggedError<Refused>()("Refused", { issue: Schema.String }) {}

/** The log belongs to a program this code does not name. */
export class WrongProgram extends Schema.TaggedError<WrongProgram>()("WrongProgram", {
  process: Schema.String,
  saved: Schema.String,
  opened: Schema.String,
}) {}

/** A record of the log cannot be read: it is damaged, or a newer kernel wrote it. */
export class Corrupt extends Schema.TaggedError<Corrupt>()("Corrupt", {
  process: Schema.String,
  index: Schema.Int,
  issue: Schema.String,
}) {}

type Internal = State.Any | State.Write | Self;

/** The process around a background fiber. `run` makes one more step in the same queue as the inputs. */
export class Self extends Context.Service<
  Self,
  {
    readonly id: string;
    readonly run: <A, E, R>(step: Effect.Effect<A, E, R>) => Effect.Effect<A, E | Down, Exclude<R, Internal>>;
  }
>()("lab/service/Process/Self") {}

export interface Process<P extends Program.Any> {
  readonly id: string;
  /** Puts an input in the log and returns its id. The same id twice is one input. */
  readonly send: <K extends keyof P["inputs"] & string>(
    name: K,
    payload: P["inputs"][K]["Type"],
    options?: { readonly id?: string },
  ) => Effect.Effect<string, StoreError>;
  /** `send`, then waits for the step: the events it said, or its typed failure. */
  readonly call: <K extends keyof P["inputs"] & string>(
    name: K,
    payload: P["inputs"][K]["Type"],
    options?: { readonly id?: string },
  ) => Effect.Effect<ReadonlyArray<Program.Event<P>>, Program.Error<P> | Refused | Down | StoreError>;
  /** Runs read-only code on the saved states. */
  readonly read: <A, E, R extends State.Any>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E>;
  /** Every event said so far, in order. */
  readonly events: Effect.Effect<ReadonlyArray<Program.Event<P> & { readonly seq: string }>>;
  readonly run: Self["Service"]["run"];
  /** Fails when the process stops. */
  readonly down: Effect.Effect<never, Down>;
}

const line = Schema.encodeSync(Records.Line);
const record = Schema.decodeUnknownEffect(Records.Line);

/** Puts an input in a process's log. The process need not be running: it takes the input when it next starts. */
export const post = <P extends Program.Any, K extends keyof P["inputs"] & string>(
  program: P,
  process: string,
  name: K,
  payload: P["inputs"][K]["Type"],
  options?: { readonly id?: string },
): Effect.Effect<string, StoreError, Store> =>
  Effect.gen(function* () {
    const store = yield* Store;
    const id = options?.id ?? crypto.randomUUID();
    const encoded = yield* Effect.orDie(Schema.encodeEffect(json(program.inputs[name]))(payload));
    yield* store.append(process, line({ _tag: "input", id, name, payload: encoded }));
    return id;
  });

/** Opens a process: folds its log, then takes its pending inputs and new ones until the scope closes. */
export const make = <P extends Program.Any, R>(
  implementation: Program.Implementation<P, R>,
  id: string,
): Effect.Effect<
  Process<P>,
  StoreError | WrongProgram | Corrupt,
  Store | Scope.Scope | Exclude<R, Internal>
> =>
  Effect.gen(function* () {
    const store = yield* Store;
    const context = yield* Effect.context<never>();
    const { program } = implementation;
    const model = Records.empty();
    const claims = new Map<string, State.Any>();
    const downed = yield* Deferred.make<never, Down>();
    let pulse = Deferred.makeUnsafe<void>();

    const catchUp = Effect.gen(function* () {
      for (const text of yield* store.read(id, model.length)) {
        const index = model.length;
        const decoded = yield* record(text).pipe(
          Effect.mapError((error) => new Corrupt({ process: id, index, issue: String(error) })),
        );
        Records.fold(model, decoded);
      }
      const last = pulse;
      pulse = Deferred.makeUnsafe();
      Deferred.doneUnsafe(last, Effect.void);
    });
    const append = (next: Records.Record) => Effect.uninterruptible(store.append(id, line(next)));

    const stamp = () => ({ _tag: "step" as const, key: crypto.randomUUID(), base: model.length });

    yield* catchUp;
    const names = [program.name, ...program.formerly];
    if (model.program !== undefined && !names.includes(model.program))
      return yield* new WrongProgram({ process: id, saved: model.program, opened: program.name });
    if (model.program !== program.name) yield* append({ _tag: "process", program: program.name });
    const retired = program.retired.filter((name) => model.states.has(name));
    if (retired.length > 0)
      yield* append({ ...stamp(), writes: Object.fromEntries(retired.map((name) => [name, null])), events: [] });
    yield* catchUp;

    const buffer = (writable: boolean, input?: string) =>
      new StepBuffer({
        stored: model.states,
        claims,
        writable,
        input,
        answers: model.answers,
        record: (input, key, value) => Effect.orDie(append({ _tag: "answer", input, key, value })),
      });

    /** One step. It ends in one append or in none. */
    const step = <A, E>(
      body: Effect.Effect<A, E, any>,
      around: Context.Context<never>,
      input?: Records.Input,
    ): Effect.Effect<Exit.Exit<A, E>, StoreError | Corrupt> =>
      Effect.gen(function* () {
        const own = buffer(true, input?.id);
        const stamped = stamp();
        const exit: Exit.Exit<A, E> = yield* implementation.around(body).pipe(
          Effect.provideService(Buffer, own),
          Effect.provideContext(around),
          Effect.exit,
        ) as Effect.Effect<Exit.Exit<A, E>>;
        const consumed = input === undefined ? {} : { input: input.id };
        if (Exit.isSuccess(exit)) {
          const changes = yield* own.changes;
          own.closed = true;
          if (input !== undefined || changes.length > 0 || own.events.length > 0)
            yield* append({
              ...stamped,
              ...consumed,
              writes: Object.fromEntries(changes.map((change) => [change.name, change.after])),
              events: own.events,
            });
        } else {
          own.closed = true;
          const failed = Cause.findErrorOption(exit.cause);
          const died = Cause.hasDies(exit.cause) || Cause.hasInterrupts(exit.cause);
          if (input !== undefined && (died || Option.isNone(failed)))
            return yield* Effect.failCause(exit.cause as Cause.Cause<never>);
          if (input !== undefined && Option.isSome(failed)) {
            const error = yield* Effect.orDie(Schema.encodeEffect(json(program.error))(failed.value));
            yield* append({ ...stamped, ...consumed, writes: {}, events: [], failure: { _tag: "failed", error } });
          }
        }
        yield* catchUp;
        // Another runner of this process saved a step first, so this one does not count. An input is still pending
        // and the loop takes it again. A step with no input is run again here.
        if (model.dropped.has(stamped.key) && input === undefined) return yield* step(body, around);
        return exit;
      });

    const take = (input: Records.Input) =>
      Effect.gen(function* () {
        const handler = implementation.inputs[input.name];
        const schema: State.Codec<unknown> | undefined = program.inputs[input.name];
        const payload =
          handler === undefined || schema === undefined
            ? Exit.fail(`this program has no input "${input.name}"`)
            : yield* Schema.decodeUnknownEffect(json(schema))(input.payload).pipe(Effect.mapError(String), Effect.exit);
        if (Exit.isSuccess(payload) && handler !== undefined) return yield* step(handler(payload.value), context, input);
        const issue = Option.getOrElse(Exit.findErrorOption(payload), () => "refused");
        yield* append({ ...stamp(), input: input.id, writes: {}, events: [], failure: { _tag: "refused", issue } });
        yield* catchUp;
      });

    const tasks = yield* Queue.unbounded<Effect.Effect<unknown, StoreError | Corrupt>>();
    const loop = Effect.gen(function* () {
      while (true) {
        const input = model.pending[0];
        if (input === undefined) yield* yield* Queue.take(tasks);
        else yield* take(input);
      }
    });
    const watch = Effect.gen(function* () {
      while (true) {
        yield* store.wait(id, model.length);
        const done = yield* Deferred.make<void>();
        yield* Queue.offer(tasks, Effect.ensuring(catchUp, Deferred.succeed(done, undefined)));
        yield* Deferred.await(done);
      }
    });
    yield* Effect.forkScoped(
      Effect.onExit(loop, (exit) =>
        Deferred.fail(downed, new Down({ cause: Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined })),
      ),
    );
    yield* Effect.forkScoped(watch);

    /** Waits until `find` has an answer, looking again after each fold. */
    const until = <A>(find: () => A | undefined): Effect.Effect<A, Down> =>
      Effect.suspend(() => {
        const last = pulse;
        const found = find();
        return found !== undefined
          ? Effect.succeed(found)
          : Effect.flatMap(Effect.raceFirst(Deferred.await(last), Deferred.await(downed)), () => until(find));
      });

    const events = (said: ReadonlyArray<Records.Said & { readonly seq?: string }>) =>
      Effect.forEach(said, (each) =>
        Schema.decodeUnknownEffect(json(program.events[each.name] as State.Codec<unknown>))(each.payload).pipe(
          Effect.orDie,
          Effect.map((payload) => ({ ...each, payload }) as Program.Event<P> & { readonly seq: string }),
        ),
      );

    const run: Self["Service"]["run"] = (body) =>
      Effect.contextWith((around: Context.Context<never>) =>
        Effect.gen(function* () {
          if (Context.getOrUndefined(around, Buffer) !== undefined)
            return yield* Effect.die(new Error("Process.Self.run was called inside a step"));
          const done = yield* Deferred.make<Exit.Exit<any, any>>();
          yield* Queue.offer(tasks, Effect.flatMap(step(body, around), (exit) => Deferred.succeed(done, exit)));
          return yield* yield* Effect.raceFirst(Deferred.await(done), Deferred.await(downed));
        }),
      ) as never;

    if (implementation.background !== undefined)
      yield* Effect.forkScoped(Effect.provideService(implementation.background, Self, { id, run }));

    const send: Process<P>["send"] = (name, payload, options) =>
      Effect.provideService(post(program, id, name, payload, options), Store, store);
    const handle: Process<P> = {
      id,
      send,
      call: (name, payload, options) =>
        Effect.gen(function* () {
          const input = yield* send(name, payload, options);
          const result = yield* until(() => model.results.get(input));
          if (result.failure?._tag === "refused") return yield* new Refused({ issue: result.failure.issue });
          if (result.failure?._tag === "failed")
            return yield* Effect.flatMap(
              Effect.orDie(Schema.decodeUnknownEffect(json(program.error))(result.failure.error)),
              Effect.fail,
            );
          return yield* events(result.events);
        }),
      read: (effect) => Effect.provideService(effect, Buffer, buffer(false)) as never,
      events: Effect.suspend(() => events(model.events)),
      run,
      down: Deferred.await(downed),
    };
    return handle;
  }) as never;
