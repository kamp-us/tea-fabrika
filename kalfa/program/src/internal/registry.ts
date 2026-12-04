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
  Schema,
  Semaphore,
  Stream,
  type Tracer,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { classifyExit } from "./exit.ts";
import { Monitors, noproc } from "./monitors.ts";
import { runnableOf } from "./parts.ts";
import { runProcess } from "./process.ts";
import {
  classOf,
  type Defect,
  type Down,
  type Ended,
  Name,
  NotChild,
  type NotStarted,
  Pid,
  type Place,
  Ref,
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

/** What a monitor call takes: the id whose first answer a repeat gets, and the watcher, a process: the app has no mailbox. */
export interface MonitorOptions {
  readonly id: string;
  readonly caller: Caller;
}

/**
 * How a name's last pid ended: owed a restart after it died on a defect, or ended for good, each with that pid and its exit reason. A defect
 * written at the death stays when a kill in the restart wait ends the name, since that kill had no pid.
 */
type Exited =
  | { readonly _tag: "restarting"; readonly last: Pid; readonly reason: Defect }
  | { readonly _tag: "ended"; readonly last: Pid; readonly reason: Ended };

/** The life of a name: forked and not ready yet, live with a pid, or its last pid ended. */
type Life = { readonly _tag: "starting" } | { readonly _tag: "live"; readonly pid: Pid } | Exited;

/**
 * One name in the table: its program's name, who started it, its life, its mailbox, whether its program can read a down message, whether a
 * terminate asked it to stop, and how long ending it waits.
 */
interface Entry {
  readonly program: string;
  /** The process that started it, by name and by its pid at the start, or none when the app did. */
  readonly parent: Caller | undefined;
  life: Life;
  /** The child's input: only this package writes to it. */
  readonly mailbox: Queue.Queue<unknown, Cause.Done>;
  /** Its program lists `Process.Down` among its inputs, so it may monitor. */
  readonly readsDown: boolean;
  /** A terminate asked it to stop: a run that then ends well ends `shutdown`, not `normal`. */
  asked: boolean;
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
  readonly monitor: (name: Name, options: MonitorOptions) => Effect.Effect<Ref>;
  readonly demonitor: (ref: Ref, options: { readonly caller: Caller }) => Effect.Effect<void>;
  /** The mailbox of a name that has a run, for the package's own writers. */
  readonly mailbox: (name: Name) => Queue.Enqueue<unknown, Cause.Done> | undefined;
  /** How the name's last pid ended, or none while it is starting or live, or when nothing holds it. */
  readonly lastExit: (name: Name) => Exited | undefined;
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

/** The journal key of one start of a name: the name, `#` and a new random id, so no two starts share one, in this app or a later one. */
const journalKey = (name: Name): Effect.Effect<string> => Effect.sync(() => `${name}#${SecureRandom.uuidV4Unsafe()}`);

/** The made-up ref, name and pid of the sample down messages. */
const sample = { ref: Ref.make("sample"), name: Name.make("sample"), pid: Pid.make("sample") };

/** A down message of each kind a watcher may get: a program reads down messages when its inputs take every one. */
const SAMPLES: ReadonlyArray<Down> = [
  ...(["normal", "shutdown", "killed"] as const).map((tag): Down => ({
    _tag: "down",
    ref: sample.ref,
    process: sample.name,
    pid: sample.pid,
    reason: { _tag: tag },
  })),
  { _tag: "down", ref: sample.ref, process: sample.name, pid: sample.pid, reason: { _tag: "defect", class: "Error" } },
  { _tag: "down", ref: sample.ref, process: sample.name, reason: { _tag: "noproc" } },
];

/** Whether a program whose inputs are `input` can read every down message. */
const readsDown = (input: Schema.Top | undefined): boolean =>
  input !== undefined && SAMPLES.every((down) => Schema.is(input)(down));

/** A new monitor's ref: a random UUID, so no two monitors share one. */
const mintRef: Effect.Effect<Ref> = Effect.sync(() => Ref.make(SecureRandom.uuidV4Unsafe()));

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
 * is ready, or once its run ended before that; each call's first answer is kept by caller and id, so a repeat gets it and does nothing.
 */
export const makeRegistry = (place: Place) =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope;
    const lock = yield* Semaphore.make(1);
    const locked = lock.withPermits(1);
    const table = new Map<Name, Entry>();
    const starts = new Answers<Deferred.Deferred<StartAnswer>>();
    const ends = new Answers<Deferred.Deferred<void, NotChild>>();
    const watches = new Answers<Ref>();
    const monitors = new Monitors<Entry>();

    /**
     * The one place a pid's end is made known, under the lock: the name's life takes the pid and its exit reason, and the pid's monitors fire.
     * 2139's links and 2144's `exited` fact hook in here.
     */
    const exited = (entry: Entry, life: Exited): Effect.Effect<void> => {
      entry.life = life;

      return monitors.fire(life.last, life.reason);
    };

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
          readsDown: readsDown(parts.input),
          asked: false,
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
                entry.life = { _tag: "live", pid };
                ready = true;

                return Deferred.succeed(answer, { _tag: "started", pid });
              }),
            ).pipe(Effect.asVoid),
          // The pid ended on a defect: its reason is written now, before the policy's wait, and its monitors fire.
          restarting: (pid, reason) =>
            locked(Effect.suspend(() => exited(entry, { _tag: "restarting", last: pid, reason }))),
        };

        /**
         * The run ended: a child never ready did not start, and its name is free again; any other ends its name. A live pid ends here, with the
         * reason its run's end gives, and its monitors fire; a pid owed a restart already ended, so its defect stays. Either way the monitors
         * this start of the name made end with it.
         */
        const settle = (exit: Exit.Exit<unknown, unknown>) =>
          locked(
            Effect.suspend(() => {
              monitors.dropWatcher(entry);

              if (ready) {
                const life = entry.life;

                switch (life._tag) {
                  case "live":
                    return exited(entry, { _tag: "ended", last: life.pid, reason: classifyExit(exit, entry.asked) });
                  case "restarting":
                    entry.life = { _tag: "ended", last: life.last, reason: life.reason };

                    return Effect.void;
                  default:
                    return Effect.void;
                }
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
              watches.forget(child.name);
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
              // The gentle stop: the input ends, so the step in flight finishes and the run ends after it, `shutdown`.
              entry.asked = true;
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

    /** The caller's start of its name: none for a raw run call, whose name is its program's and is in no table. */
    const lookup = (caller: Caller): Entry | undefined =>
      Schema.is(Name)(caller.name) ? table.get(caller.name) : undefined;

    /**
     * Binds a monitor to the live pid of `name`, for the caller's start of its name, or, with no live pid, puts `noproc` in the caller's mailbox
     * at once. A caller with no name in the table, a raw run call, or whose program cannot read a down message dies here, where the mistake is.
     */
    const monitor = (name: Name, options: MonitorOptions): Effect.Effect<Ref> =>
      locked(
        Effect.gen(function* () {
          const first = watches.get(options);

          if (first !== undefined) {
            return first;
          }

          const watcher = lookup(options.caller);

          if (watcher === undefined) {
            return yield* Effect.die(
              new Error(`program ${options.caller.name}: a process with no name in the table cannot monitor ${name}`),
            );
          }

          if (!watcher.readsDown) {
            return yield* Effect.die(
              new Error(
                `program ${watcher.program}: its inputs do not list Process.Down, so it cannot monitor ${name}`,
              ),
            );
          }

          const ref = yield* mintRef;
          const target = table.get(name);

          watches.set(options, ref);

          if (target?.life._tag === "live") {
            monitors.add(ref, name, target.life.pid, watcher);
          } else {
            yield* noproc(watcher, ref, name);
          }

          return ref;
        }),
      );

    /** Stops the caller's monitor `ref`; one that fired or never was does nothing, and another watcher's is a defect. */
    const demonitor = (ref: Ref, options: { readonly caller: Caller }): Effect.Effect<void> =>
      locked(
        Effect.suspend(() => {
          const watcher = lookup(options.caller);

          return monitors.remove(ref, watcher) === "other"
            ? Effect.die(
                new Error(`process ${options.caller.name} cannot stop monitor ${ref}: another process made it`),
              )
            : Effect.void;
        }),
      );

    const lastExit = (name: Name): Exited | undefined => {
      const life = table.get(name)?.life;

      return life?._tag === "restarting" || life?._tag === "ended" ? life : undefined;
    };

    const registry: Registry = {
      place,
      start,
      terminate,
      whereis,
      monitor,
      demonitor,
      mailbox: (name) => table.get(name)?.mailbox,
      lastExit,
    };

    return registry;
  });

const registries = new WeakMap<object, Registry>();

/** Notes the registry under the service made over it, so the package's own writers find a child's mailbox. */
export const remember = <S extends object>(service: S, registry: Registry): S => {
  registries.set(service, registry);

  return service;
};

/** The registry under a `Process` service made by `Process.layerMemory`, or none for any other. */
export const registryOf = (service: object): Registry | undefined => registries.get(service);
