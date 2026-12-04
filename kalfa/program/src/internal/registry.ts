import {
  Cause,
  type Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Option,
  Queue,
  Semaphore,
  Stream,
  type Tracer,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { deliver } from "../Step.ts";
import { runnableOf } from "./parts.ts";
import { runProcess } from "./process.ts";
import {
  classOf,
  type Name,
  NoProcess,
  NotChild,
  type NotStarted,
  type Pid,
  type Place,
  type StartAnswer,
  type Where,
} from "./schemas.ts";
import type { Hooks } from "./self.ts";
import { withoutStep } from "./step.ts";
import { runSupervised } from "./supervise.ts";

/** Who calls: a process, by its name and its pid at the call, or the app when left out. */
interface Caller {
  readonly name: string;
  readonly pid: Pid;
}

/** What every call that changes the table takes: the id whose first answer a repeat gets, and who calls. */
export interface CallOptions {
  readonly id: string;
  readonly caller?: Caller | undefined;
}

/** What a start takes, with its types erased: the public `ChildSpec` carries them. */
interface Child {
  readonly name: Name;
  readonly program: object;
  readonly args?: unknown;
  readonly shutdown?: Duration.Input | undefined;
}

/**
 * The life of a name: forked and not ready yet, whatever dies before its first ready life; live with a pid; down, its last pid dead and its
 * restart policy not yet answered, done once the name leaves `down`; owed a restart after its last pid died; or ended.
 */
type Life =
  | { readonly _tag: "starting" }
  | { readonly _tag: "live"; readonly pid: Pid }
  | { readonly _tag: "down"; readonly last: Pid; readonly answered: Deferred.Deferred<void> }
  | { readonly _tag: "restarting"; readonly last: Pid }
  | { readonly _tag: "ended" };

/** One name in the table: its program's name, who started it, its life, its mailbox and how long ending it waits. */
interface Entry {
  readonly program: string;
  /** The process that started it, by name and by its pid at the start, or none when the app did. */
  readonly parent: Caller | undefined;
  life: Life;
  /** The child's input: only this package writes to it. */
  readonly mailbox: Queue.Queue<unknown, Cause.Done>;
  readonly shutdown: Duration.Duration;
  /** Done once the child's run has ended, however it ended. */
  readonly ended: Deferred.Deferred<void>;
  fiber: Fiber.Fiber<unknown, unknown> | undefined;
}

/** The memory place: the table of names, and what each call answers. */
interface Registry {
  readonly place: Place;
  readonly start: (child: Child, options: CallOptions) => Effect.Effect<StartAnswer>;
  readonly terminate: (name: Name, options: CallOptions) => Effect.Effect<void, NotChild>;
  readonly whereis: (name: Name) => Effect.Effect<Option.Option<Where>>;
  readonly send: (name: Name, message: unknown, options: CallOptions) => Effect.Effect<void, NoProcess>;
}

/** The shutdown time when a child spec names none: five seconds, OTP's worker default. */
const SHUTDOWN: Duration.Input = "5 seconds";

/**
 * The first answer of each call, by its caller's name, or the app's `null`, then by its id, so two callers' equal ids never meet. A name started
 * again drops what its callers kept, so a new process under a reused name gets no answer of the old one.
 */
class Answers<A> {
  private readonly byCaller = new Map<string | null, Map<string, A>>();

  get(options: CallOptions): A | undefined {
    return this.byCaller.get(options.caller?.name ?? null)?.get(options.id);
  }

  set(options: CallOptions, answer: A): void {
    const caller = options.caller?.name ?? null;
    const kept = this.byCaller.get(caller) ?? new Map<string, A>();

    kept.set(options.id, answer);
    this.byCaller.set(caller, kept);
  }

  /** Forgets every answer `name`'s calls kept, when a new process starts under it. */
  forget(name: Name): void {
    this.byCaller.delete(name);
  }
}

/** Moves a name to its next life, and lets go every send that waited while it was `down`. Called under the table's lock. */
const move = (entry: Entry, life: Life): Effect.Effect<void> =>
  Effect.suspend(() => {
    const before = entry.life;

    entry.life = life;

    return before._tag === "down" ? Deferred.succeed(before.answered, undefined) : Effect.void;
  }).pipe(Effect.asVoid);

/** What one try of a send found: its answer, or a name still `down`, whose policy's answer the send waits for before it tries again. */
type Tried =
  | { readonly _tag: "answered"; readonly exit: Exit.Exit<void, NoProcess> }
  | { readonly _tag: "wait"; readonly until: Deferred.Deferred<void> };

/** The journal key of one start of a name: the name, `#` and a new random id, so no two starts share one, in this app or a later one. */
const journalKey = (name: Name): Effect.Effect<string> => Effect.sync(() => `${name}#${SecureRandom.uuidV4Unsafe()}`);

/** Why a start did not happen, from how the child's run ended before it was ready: a defect, a typed error, or an interrupt. */
const notStarted = (exit: Exit.Exit<unknown, unknown>): NotStarted => {
  if (Exit.isSuccess(exit)) {
    return { _tag: "defect", class: "Ended" };
  }

  const defect = exit.cause.reasons.find(Cause.isDieReason);

  if (defect !== undefined) {
    return { _tag: "defect", class: classOf(defect.defect) };
  }

  const error = exit.cause.reasons.find(Cause.isFailReason);

  return error === undefined
    ? { _tag: "defect", class: "Interrupted" }
    : { _tag: "error", class: classOf(error.error) };
};

/**
 * The memory place: one table of names, changed under one lock, so a check and the start it leads to are one move. Each child runs in the
 * layer's scope, with the services of the call that started it but none of its step's, and reads its mailbox. A start answers once the child
 * is ready, or once its run ended before that; each call's first answer is kept by caller and id, so a repeat gets it and does nothing. A
 * send hands a message to a live name's mailbox, or a name owed a restart, wrapped as a delivery with no id, so the receiver mints its own.
 */
export const makeRegistry = (place: Place) =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope;
    const lock = yield* Semaphore.make(1);
    const locked = lock.withPermits(1);
    const table = new Map<Name, Entry>();
    const starts = new Answers<Deferred.Deferred<StartAnswer>>();
    const ends = new Answers<Deferred.Deferred<void, NotChild>>();
    const sends = new Answers<Exit.Exit<void, NoProcess>>();

    /** Forks the child's run under `name`, as `starting`, and settles the start's answer when it is ready or its run ends. */
    const launch = (
      child: Child,
      parent: Caller | undefined,
      answer: Deferred.Deferred<StartAnswer>,
      link: Tracer.AnySpan | undefined,
    ) =>
      Effect.gen(function* () {
        const { parts, policy } = runnableOf(child.program);
        const mailbox = yield* Queue.make<unknown, Cause.Done>();
        const entry: Entry = {
          program: parts.name,
          parent,
          life: { _tag: "starting" },
          mailbox,
          shutdown: Duration.fromInputUnsafe(child.shutdown ?? SHUTDOWN),
          ended: yield* Deferred.make<void>(),
          fiber: undefined,
        };
        let ready = false;

        const hooks: Hooks = {
          name: child.name,
          journal: yield* journalKey(child.name),
          link,
          ready: (pid) =>
            locked(
              Effect.suspend(() => {
                ready = true;

                return Effect.andThen(
                  move(entry, { _tag: "live", pid }),
                  Deferred.succeed(answer, { _tag: "started", pid }),
                );
              }),
            ).pipe(Effect.asVoid),
          // Before its first ready life a name stays `starting`, whatever its init's deaths and its policy's answers.
          down: (pid) =>
            locked(
              Effect.suspend(() =>
                ready
                  ? Effect.flatMap(Deferred.make<void>(), (answered) =>
                      move(entry, { _tag: "down", last: pid, answered }),
                    )
                  : Effect.void,
              ),
            ),
          decided: (pid, owed) =>
            locked(
              Effect.suspend(() =>
                ready ? move(entry, owed ? { _tag: "restarting", last: pid } : { _tag: "ended" }) : Effect.void,
              ),
            ),
        };

        /** The run ended: a child never ready did not start, and its name is free again; any other ends its name. */
        const settle = (exit: Exit.Exit<unknown, unknown>) =>
          locked(
            Effect.suspend(() => {
              if (ready) {
                return move(entry, { _tag: "ended" });
              }

              if (table.get(child.name) === entry) {
                table.delete(child.name);
              }

              return Deferred.succeed(answer, { _tag: "not_started", reason: notStarted(exit) });
            }),
          ).pipe(Effect.andThen(Deferred.succeed(entry.ended, undefined)));

        const given = { args: child.args, hasArgs: parts.hasArgs };
        const input = Stream.fromQueue(mailbox);
        const run =
          policy === undefined
            ? runProcess(parts, given, input, hooks)
            : runSupervised(parts, given, input, policy, hooks);

        table.set(child.name, entry);
        entry.fiber = yield* Stream.runDrain(run).pipe(
          Effect.onExit(settle),
          // The fork takes the caller's context, set whole without its step's keys and its span, not merged onto it, so none of them
          // reaches the child.
          Effect.updateContext((caller: Context.Context<never>) => withoutStep(caller)),
          Effect.forkIn(scope),
        );
      });

    const start = (child: Child, options: CallOptions): Effect.Effect<StartAnswer> =>
      Effect.gen(function* () {
        const link = Option.getOrUndefined(yield* Effect.option(Effect.currentSpan));
        const answer = yield* locked(
          Effect.gen(function* () {
            const first = starts.get(options);

            if (first !== undefined) {
              return first;
            }

            const made = yield* Deferred.make<StartAnswer>();
            const held = table.get(child.name);

            if (held?.life._tag === "live") {
              yield* Deferred.succeed(made, { _tag: "already_started", pid: held.life.pid });
            } else if (held !== undefined && held.life._tag !== "ended") {
              yield* Deferred.succeed(made, { _tag: "already_present" });
            } else {
              starts.forget(child.name);
              ends.forget(child.name);
              sends.forget(child.name);
              yield* launch(child, options.caller, made, link);
            }

            starts.set(options, made);

            return made;
          }),
        );

        return yield* Deferred.await(answer);
      });

    /** Waits for the child's run to end, up to its shutdown time, then interrupts it and waits for that. */
    const stop = (entry: Entry): Effect.Effect<void> =>
      Deferred.await(entry.ended).pipe(
        Effect.timeoutOption(entry.shutdown),
        Effect.flatMap(
          Option.match({
            onSome: () => Effect.void,
            onNone: () =>
              Effect.andThen(
                entry.fiber === undefined ? Effect.void : Fiber.interrupt(entry.fiber),
                Deferred.await(entry.ended),
              ),
          }),
        ),
      );

    const terminate = (name: Name, options: CallOptions): Effect.Effect<void, NotChild> =>
      Effect.gen(function* () {
        const answer = yield* locked(
          Effect.gen(function* () {
            const first = ends.get(options);

            if (first !== undefined) {
              return first;
            }

            const made = yield* Deferred.make<void, NotChild>();
            const entry = table.get(name);

            ends.set(options, made);

            if (entry === undefined || entry.parent?.name !== options.caller?.name) {
              yield* Deferred.fail(made, new NotChild({ process: name }));
            } else if (entry.life._tag === "ended") {
              yield* Deferred.succeed(made, undefined);
            } else {
              // The gentle stop: the input ends, so the step in flight finishes and the run ends after it.
              yield* Queue.end(entry.mailbox);
              yield* Effect.forkIn(Effect.andThen(stop(entry), Deferred.succeed(made, undefined)), scope);
            }

            return made;
          }),
        );

        return yield* Deferred.await(answer);
      });

    const whereis = (name: Name): Effect.Effect<Option.Option<Where>> =>
      Effect.sync(() => {
        const entry = table.get(name);

        return entry?.life._tag === "live"
          ? Option.some({ pid: entry.life.pid, place, program: entry.program })
          : Option.none();
      });

    /** One try of a send, under the lock: the first answer of its caller and id, a wait on a `down` name, or a new answer, kept. */
    const trySend = (name: Name, message: unknown, options: CallOptions): Effect.Effect<Tried> =>
      locked(
        Effect.gen(function* () {
          const first = sends.get(options);

          if (first !== undefined) {
            return { _tag: "answered", exit: first } as const;
          }

          const entry = table.get(name);

          if (entry?.life._tag === "down") {
            return { _tag: "wait", until: entry.life.answered } as const;
          }

          const owed = entry?.life._tag === "live" || entry?.life._tag === "restarting";
          // A mailbox already ended, by `terminateChild`, takes nothing.
          const offered = entry !== undefined && owed && (yield* Queue.offer(entry.mailbox, deliver(message, {})));
          const exit: Exit.Exit<void, NoProcess> = offered ? Exit.void : Exit.fail(new NoProcess({ process: name }));

          sends.set(options, exit);

          return { _tag: "answered", exit } as const;
        }),
      );

    const send = (name: Name, message: unknown, options: CallOptions): Effect.Effect<void, NoProcess> =>
      Effect.flatMap(trySend(name, message, options), (tried) =>
        tried._tag === "answered"
          ? tried.exit
          : Effect.andThen(Deferred.await(tried.until), send(name, message, options)),
      );

    const registry: Registry = {
      place,
      start,
      terminate,
      whereis,
      send,
    };

    return registry;
  });

const registries = new WeakMap<object, Registry>();

/** Notes the registry under the service made over it, so the laws can read the table with no call and no span. */
export const remember = <S extends object>(service: S, registry: Registry): S => {
  registries.set(service, registry);

  return service;
};

/** The registry under a `Process` service made by `Process.layerMemory`, or none for any other. */
export const registryOf = (service: object): Registry | undefined => registries.get(service);
