import {
  Cause,
  type Context,
  Deferred,
  Duration,
  Effect,
  ErrorReporter,
  Exit,
  Fiber,
  Match,
  Option,
  Queue,
  Schema,
  Semaphore,
  Stream,
  type Tracer,
} from "effect";
import { SecureRandom } from "effect/crypto";

import { deliver as wrapped } from "../Step.ts";
import { classifyExit } from "./exit.ts";
import { type Facts, noFacts } from "./facts.ts";
import { Monitors, noproc } from "./monitors.ts";
import { hasArgs, runnableOf } from "./parts.ts";
import { runProcess } from "./process.ts";
import {
  classOf,
  type Defect,
  type Down,
  type Ended,
  Exit as ExitMessage,
  type ExitSignal,
  type LinkAnswer,
  Name,
  NoProcess,
  NotChild,
  type NotStarted,
  Pid,
  type Place,
  Ref,
  type StartAnswer,
  type Where,
} from "./schemas.ts";
import type { Hooks } from "./self.ts";
import { type Arrival, land, traps } from "./signal.ts";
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
 * How a name's last pid ended: owed a restart after it died on a defect, ended for good, each with that pid and its exit reason, or taken over,
 * when another place opened its journal: that pid was never ended, it runs on there, so nothing here tells of it. A defect written at the death
 * stays when a kill in the restart wait ends the name, since that kill had no pid.
 */
type Exited =
  | { readonly _tag: "restarting"; readonly last: Pid; readonly reason: Defect }
  | { readonly _tag: "ended"; readonly last: Pid; readonly reason: Ended }
  | { readonly _tag: "taken_over"; readonly last: Pid };

/** Whether a name's life is over in this place, so a start of the name is a fresh start: ended, or taken over by another place. */
const isOver = (life: Life): boolean => life._tag === "ended" || life._tag === "taken_over";

/**
 * The life of a name: forked and not ready yet, whatever dies before its first ready life; live with a pid; down, its last pid dead of a
 * defect and its restart policy not yet answered, `answered` done once the name leaves `down`; or its last pid ended.
 */
type Life =
  | { readonly _tag: "starting" }
  | { readonly _tag: "live"; readonly pid: Pid }
  | {
      readonly _tag: "down";
      readonly last: Pid;
      readonly reason: Defect;
      readonly answered: Deferred.Deferred<void>;
    }
  | Exited;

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
  /** Whether its program lists the exit message among its inputs. */
  readonly traps: boolean;
  /** Its program lists `Process.Down` among its inputs, so it may monitor. */
  readonly readsDown: boolean;
  /** The pid of the life it is living, from its start until it ends: a pid that ended is never current. */
  current: Pid | undefined;
  /** Someone asked it to stop: `terminateChild`. */
  asked: boolean;
  /** Why something outside ended it at once: a signal it did not trap. The first one wins. */
  stopping: Ended | undefined;
  /** The pid whose `started` fact was sent, from just before it was sent until its `exited` is: a life ended in between owes its end too. */
  sent: Pid | undefined;
}

/** One pid from its start until it ends: whose life it is, and the pids it is linked to. */
interface Linked {
  readonly entry: Entry;
  readonly links: Set<Pid>;
}

/**
 * What feeds one start of a name: its process name, its mailbox, where the place's own messages go (Exit and Down messages, and the end a
 * gentle stop puts there), and `since`, the log position of that start's first `started` fact once it is kept: none where no log keeps it.
 */
export type Inputs = (
  name: Name,
  mailbox: Queue.Dequeue<unknown, Cause.Done>,
  since: Effect.Effect<Option.Option<number>>,
) => Stream.Stream<unknown, unknown>;

/** The memory place's input: its mailbox alone, where a send puts each message. */
const fromMailbox: Inputs = (_name, mailbox) => Stream.fromQueue(mailbox);

/** The memory place: the table of names, and what each call answers. */
export interface Registry {
  readonly place: Place;
  readonly start: (child: Child, options: CallOptions) => Effect.Effect<StartAnswer>;
  readonly terminate: (name: Name, options: CallOptions) => Effect.Effect<void, NotChild>;
  readonly whereis: (name: Name) => Effect.Effect<Option.Option<Where>>;
  /** Ties the caller's pid to the live pid of `name`, both ways, or answers `noproc` when it has none. */
  readonly link: (name: Name, caller: Caller) => Effect.Effect<LinkAnswer>;
  /** Unties the caller's pid and `pid`, both ways. */
  readonly unlink: (pid: Pid, caller: Caller) => Effect.Effect<void>;
  /** Sends an exit signal to `pid`, once per caller and id. A pid that is not live gets nothing. */
  readonly exit: (pid: Pid, signal: ExitSignal, options: CallOptions) => Effect.Effect<void>;
  readonly monitor: (name: Name, options: MonitorOptions) => Effect.Effect<Ref>;
  readonly demonitor: (ref: Ref, options: { readonly caller: Caller }) => Effect.Effect<void>;
  /** Hands one message to `name`'s live process, or keeps it while a restart is owed; any other name fails `NoProcess`. */
  readonly send: (
    name: Name,
    message: unknown,
    options: CallOptions,
  ) => Effect.Effect<void, NoProcess>;
  /** The mailbox of a name that has a run, for the package's own writers. */
  readonly mailbox: (name: Name) => Queue.Enqueue<unknown, Cause.Done> | undefined;
  /** The pids linked to `pid`, or none once it ended: for the laws. */
  readonly linksOf: (pid: Pid) => ReadonlyArray<Pid> | undefined;
  /** How the name's last pid ended, or none while it is starting, live or down, or when nothing holds it. */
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

/**
 * The life of a name whose run ended with `reason`: the pid that was current ends with it, whether or not that life was ever ready; with no
 * pid current, its last life died of a defect, down or owed a restart, and the life keeps the pid and the defect it died of.
 */
const endOf = (life: Life, current: Pid | undefined, reason: Ended): Life => {
  if (current !== undefined) {
    return { _tag: "ended", last: current, reason };
  }

  return life._tag === "restarting" || life._tag === "down"
    ? { _tag: "ended", last: life.last, reason: life.reason }
    : life;
};

/** Moves a name to its next life, and lets go every send that waited while it was `down`. Called under the table's lock. */
const move = (entry: Entry, life: Life): Effect.Effect<void> =>
  Effect.suspend(() => {
    const before = entry.life;

    entry.life = life;

    return before._tag === "down" && life !== before
      ? Deferred.succeed(before.answered, undefined)
      : Effect.void;
  }).pipe(Effect.asVoid);

/** What one try of a send found: its answer, or a name still `down`, whose policy's answer the send waits for before it tries again. */
type Tried =
  | { readonly _tag: "answered"; readonly exit: Exit.Exit<void, NoProcess> }
  | { readonly _tag: "wait"; readonly until: Deferred.Deferred<void> };

/** The journal key of one start of a name: the name, `#` and a new random id, so no two starts share one, in this app or a later one. */
const journalKey = (name: Name): Effect.Effect<string> =>
  Effect.sync(() => `${name}#${SecureRandom.uuidV4Unsafe()}`);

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
  {
    _tag: "down",
    ref: sample.ref,
    process: sample.name,
    pid: sample.pid,
    reason: { _tag: "defect", class: "Error" },
  },
  { _tag: "down", ref: sample.ref, process: sample.name, reason: { _tag: "noproc" } },
];

/** Whether a program whose inputs are `input` can read every down message. */
const readsDown = (input: Schema.Top | undefined): boolean =>
  input !== undefined && SAMPLES.every((down) => Schema.is(input)(down));

/** A new monitor's ref: a random UUID, so no two monitors share one. */
const mintRef: Effect.Effect<Ref> = Effect.sync(() => Ref.make(SecureRandom.uuidV4Unsafe()));

/** Why a start did not happen, from how the child's run ended before it was ready: a defect, a typed error, or an interrupt. */
export const notStarted = (exit: Exit.Exit<unknown, unknown>): NotStarted => {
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
 * Each life is told to `facts`: `started` once it is ready, before it is `live`, and `exited` once it ends, before its name does, for every
 * pid whose `started` was sent, kept or not.
 */
export const makeRegistry = (place: Place, facts: Facts = noFacts, inputs: Inputs = fromMailbox) =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope;
    const lock = yield* Semaphore.make(1);
    const locked = lock.withPermits(1);
    const table = new Map<Name, Entry>();
    const starts = new Answers<Deferred.Deferred<StartAnswer>>();
    const ends = new Answers<Deferred.Deferred<void, NotChild>>();
    const sends = new Answers<Exit.Exit<void, NoProcess>>();
    const signals = new Answers<true>();
    const pids = new Map<Pid, Linked>();
    const watches = new Answers<Ref>();
    const monitors = new Monitors<Entry>();

    /**
     * What one signal does at `entry`'s pid, `from` the pid it came from, if any: nothing, an Exit message in its mailbox, after every message
     * put there before it, or its end now, as a stop from outside, so a supervised process is not restarted. The end is forked, never awaited:
     * the run's own end takes the lock this holds.
     */
    const deliver = (
      entry: Entry,
      arrival: Arrival<Ended>,
      from: Pid | undefined,
    ): Effect.Effect<void> => {
      const landing = land(arrival, entry.traps);

      switch (landing._tag) {
        case "ignore":
          return Effect.void;
        case "trap":
          return Queue.offer(
            entry.mailbox,
            ExitMessage.make(
              from === undefined
                ? { reason: landing.reason }
                : { pid: from, reason: landing.reason },
            ),
          ).pipe(Effect.asVoid);
        case "end": {
          const fiber = entry.fiber;

          entry.stopping ??= landing.reason;

          return fiber === undefined
            ? Effect.void
            : Effect.asVoid(Effect.forkIn(Fiber.interrupt(fiber), scope));
        }
      }
    };

    /**
     * The one place a pid's end is told, under the lock: the pid leaves the table, each pid linked to it is untied and gets the signal of its
     * end, and each monitor on it fires, in the order it was made. Its `exited` fact is told outside the lock, by `tellEnd`.
     */
    const exited = (entry: Entry, pid: Pid, reason: Ended): Effect.Effect<void> =>
      Effect.suspend(() => {
        const own = pids.get(pid);

        pids.delete(pid);

        if (entry.current === pid) {
          entry.current = undefined;
        }

        const links =
          own === undefined
            ? Effect.void
            : Effect.forEach(
                own.links,
                (partner) => {
                  const linked = pids.get(partner);

                  linked?.links.delete(pid);

                  return linked === undefined
                    ? Effect.void
                    : deliver(linked.entry, { _tag: "link", reason }, pid);
                },
                { discard: true },
              );

        return Effect.andThen(links, monitors.fire(pid, reason));
      });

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
          traps: traps(parts.input),
          readsDown: readsDown(parts.input),
          current: undefined,
          asked: false,
          stopping: undefined,
          sent: undefined,
        };
        let ready = false;
        const journal = yield* journalKey(child.name);
        // The log position of this start's first `started` fact: the input of this start reads only what came after it.
        const since = yield* Deferred.make<Option.Option<number>>();

        /**
         * Tells the port that `pid` ended, when its `started` was sent. A failure is reported and changes nothing: the life is over already,
         * and its name ends as it would have.
         */
        const tellEnd = (pid: Pid | undefined, reason: Ended, down = false): Effect.Effect<void> =>
          Effect.suspend(() => {
            if (pid === undefined || entry.sent !== pid) {
              return Effect.void;
            }

            entry.sent = undefined;

            return facts
              .exited(child.name, {
                _tag: "exited",
                pid,
                reason,
                ...(down ? { down: true as const } : {}),
              })
              .pipe(Effect.catchCause(ErrorReporter.report));
          });

        /** Tells the port what a down or owed name came to: a restart owed, or its end. A failure is reported and changes nothing. */
        const tellDecided = (fact: {
          readonly _tag: "owed" | "ended";
          readonly pid: Pid;
        }): Effect.Effect<void> =>
          facts.decided(child.name, fact).pipe(Effect.catchCause(ErrorReporter.report));

        /**
         * Tells the port that the name was taken over, so it no longer reads live. The fact is for `pid` when its `started` was sent; a restart
         * taken over before it sent one leaves the name owed for its last pid, so the fact is for that pid. It is no `exited`: the process
         * lives on where its journal was opened again. A failure is reported and changes nothing.
         */
        const tellTakenOver = (pid: Pid | undefined): Effect.Effect<void> =>
          Effect.suspend(() => {
            const life = entry.life;
            const last =
              pid !== undefined && entry.sent === pid
                ? pid
                : life._tag === "restarting"
                  ? life.last
                  : undefined;

            if (last === undefined) {
              return Effect.void;
            }

            entry.sent = undefined;

            return facts
              .decided(child.name, { _tag: "taken_over", pid: last })
              .pipe(Effect.catchCause(ErrorReporter.report));
          });

        const hooks: Hooks = {
          name: child.name,
          journal,
          link,
          begin: (pid) =>
            locked(
              Effect.sync(() => {
                entry.current = pid;
                pids.set(pid, { entry, links: new Set() });
              }),
            ),
          ready: (pid) =>
            Effect.suspend(() => {
              // Marked before the append: a life ended while the append is out, or after one that failed but was kept, still owes its end.
              entry.sent = pid;

              return facts.started({
                _tag: "started",
                pid,
                process: child.name,
                program: parts.name,
                ...(parent === undefined
                  ? {}
                  : { parent: { process: parent.name, pid: parent.pid } }),
                place,
                journal,
              });
            }).pipe(
              Effect.tap((position) => Deferred.succeed(since, position)),
              Effect.andThen(
                locked(
                  Effect.suspend(() => {
                    ready = true;

                    return Effect.andThen(
                      move(entry, { _tag: "live", pid }),
                      Deferred.succeed(answer, { _tag: "started", pid }),
                    );
                  }),
                ),
              ),
              Effect.asVoid,
            ),
          // The pid ended on a defect: its reason is written now, before the policy is asked, and its end is told. Before its first ready
          // life a name stays `starting`, whatever its init's deaths and its policy's answers.
          down: (pid, reason) =>
            locked(
              Effect.gen(function* () {
                if (ready) {
                  yield* move(entry, {
                    _tag: "down",
                    last: pid,
                    reason,
                    answered: yield* Deferred.make<void>(),
                  });
                }

                yield* exited(entry, pid, reason);
              }),
            ).pipe(Effect.andThen(Effect.suspend(() => tellEnd(pid, reason, ready)))),
          // The answer is written once the name has left `down`: a send that waited on the facts reads it next.
          decided: (pid, owed) =>
            locked(
              Effect.gen(function* () {
                const life = entry.life;

                if (life._tag !== "down") {
                  return false;
                }

                yield* move(
                  entry,
                  owed
                    ? { _tag: "restarting", last: pid, reason: life.reason }
                    : { _tag: "ended", last: pid, reason: life.reason },
                );

                return true;
              }),
            ).pipe(
              Effect.flatMap((moved) =>
                moved ? tellDecided({ _tag: owed ? "owed" : "ended", pid }) : Effect.void,
              ),
            ),
        };

        /** Why the run ended: the reason someone outside gave, or else the one its end says. */
        const reasonOf = (exit: Exit.Exit<unknown, unknown>) =>
          entry.stopping ?? classifyExit(exit, entry.asked);

        /**
         * The run ended: its pid's end is told to the port first. Then the pid it lived on ends, unless a restart owed already ended it, with
         * the reason someone outside gave or else the one its end says, and the name records that pid, even one still booting. A pid taken
         * over is not ended: it leaves this place's table and tells no link and no monitor, since it runs on where its journal was opened
         * again; the port hears a `taken_over` fact, no `exited`, so the name no longer reads live. A child never ready did not start, and its name is free again; any other ends its name. Either way the monitors this
         * start of the name made end with it.
         */
        const settle = (exit: Exit.Exit<unknown, unknown>) =>
          Effect.suspend(() => {
            const told = reasonOf(exit);

            return told._tag === "taken_over"
              ? tellTakenOver(entry.current)
              : tellEnd(entry.current, told);
          }).pipe(
            Effect.andThen(
              locked(
                Effect.gen(function* () {
                  const pid = entry.current;

                  monitors.dropWatcher(entry);
                  const reason = reasonOf(exit);

                  if (reason._tag === "taken_over") {
                    if (pid !== undefined) {
                      pids.delete(pid);
                      entry.current = undefined;
                    }

                    if (ready && pid !== undefined) {
                      yield* move(entry, { _tag: "taken_over", last: pid });

                      return undefined;
                    }
                  } else {
                    if (pid !== undefined) {
                      yield* exited(entry, pid, reason);
                    }

                    if (ready) {
                      const before = entry.life;

                      yield* move(entry, endOf(before, pid, reason));

                      // Stopped while down or owed: no pid ended now, so the name's end is its own fact.
                      return pid === undefined &&
                        (before._tag === "down" || before._tag === "restarting")
                        ? before.last
                        : undefined;
                    }
                  }

                  if (table.get(child.name) === entry) {
                    table.delete(child.name);
                  }

                  yield* Deferred.succeed(answer, {
                    _tag: "not_started",
                    reason: notStarted(exit),
                  });

                  return undefined;
                }),
              ),
            ),
            Effect.flatMap((last) =>
              last === undefined ? Effect.void : tellDecided({ _tag: "ended", pid: last }),
            ),
            Effect.andThen(Deferred.succeed(entry.ended, undefined)),
          );

        const given = { args: child.args, hasArgs: hasArgs(parts) };
        const input = inputs(child.name, mailbox, Deferred.await(since));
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
            } else if (held !== undefined && !isOver(held.life)) {
              yield* Deferred.succeed(made, { _tag: "already_present" });
            } else {
              starts.forget(child.name);
              ends.forget(child.name);
              sends.forget(child.name);
              signals.forget(child.name);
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
            } else if (isOver(entry.life)) {
              yield* Deferred.succeed(made, undefined);
            } else {
              // Queue.end keeps earlier messages and refuses another shutdown even from a call with a fresh id.
              if (entry.traps) {
                yield* Match.value(entry.life).pipe(
                  Match.tag("live", () =>
                    deliver(entry, { _tag: "exit", signal: "shutdown" }, options.caller?.pid),
                  ),
                  Match.orElse(() => Effect.void),
                );
              }

              entry.asked = true;
              yield* Queue.end(entry.mailbox);
              yield* Effect.forkIn(
                Effect.andThen(stop(entry), Deferred.succeed(made, undefined)),
                scope,
              );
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

    /** The caller's own pid in the table: a caller this place does not run, such as a raw run call, is a defect. */
    const ownOf = (call: string, caller: Caller): Effect.Effect<Linked> => {
      const own = pids.get(caller.pid);

      return own === undefined
        ? Effect.die(new Error(`${call}: ${caller.name} is not a process this place runs`))
        : Effect.succeed(own);
    };

    const link = (name: Name, caller: Caller): Effect.Effect<LinkAnswer> =>
      locked(
        Effect.map(ownOf("program.link", caller), (own): LinkAnswer => {
          const held = table.get(name);
          const pid = held?.life._tag === "live" ? held.life.pid : undefined;
          const target = pid === undefined ? undefined : pids.get(pid);

          if (pid === undefined || target === undefined) {
            return { _tag: "noproc" };
          }

          // A link to oneself is nothing: the pid's own end finds itself gone from the table, so it tells nobody.
          own.links.add(pid);
          target.links.add(caller.pid);

          return { _tag: "linked", pid };
        }),
      );

    const unlink = (pid: Pid, caller: Caller): Effect.Effect<void> =>
      locked(
        Effect.map(ownOf("program.unlink", caller), (own) => {
          own.links.delete(pid);
          pids.get(pid)?.links.delete(caller.pid);
        }),
      );

    const exit = (pid: Pid, signal: ExitSignal, options: CallOptions): Effect.Effect<void> =>
      locked(
        Effect.suspend(() => {
          if (signals.get(options) !== undefined) {
            return Effect.void;
          }

          signals.set(options, true);

          const target = pids.get(pid);

          return target === undefined
            ? Effect.void
            : deliver(target.entry, { _tag: "exit", signal }, options.caller?.pid);
        }),
      );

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
              new Error(
                `program ${options.caller.name}: a process with no name in the table cannot monitor ${name}`,
              ),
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
                new Error(
                  `process ${options.caller.name} cannot stop monitor ${ref}: another process made it`,
                ),
              )
            : Effect.void;
        }),
      );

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
          const offered =
            entry !== undefined &&
            owed &&
            (yield* Queue.offer(entry.mailbox, wrapped(message, {})));
          const exit: Exit.Exit<void, NoProcess> = offered
            ? Exit.void
            : Exit.fail(new NoProcess({ process: name }));

          sends.set(options, exit);

          return { _tag: "answered", exit } as const;
        }),
      );

    const send = (
      name: Name,
      message: unknown,
      options: CallOptions,
    ): Effect.Effect<void, NoProcess> =>
      Effect.flatMap(trySend(name, message, options), (tried) =>
        tried._tag === "answered"
          ? tried.exit
          : Effect.andThen(Deferred.await(tried.until), send(name, message, options)),
      );

    const lastExit = (name: Name): Exited | undefined => {
      const life = table.get(name)?.life;

      return life?._tag === "restarting" || life?._tag === "ended" || life?._tag === "taken_over"
        ? life
        : undefined;
    };

    const registry: Registry = {
      place,
      start,
      terminate,
      whereis,
      link,
      unlink,
      exit,
      monitor,
      demonitor,
      send,
      mailbox: (name) => table.get(name)?.mailbox,
      linksOf: (pid) => {
        const linked = pids.get(pid);

        return linked === undefined ? undefined : [...linked.links];
      },
      lastExit,
    };

    return registry;
  });

/** The registry under each `Process` service made by `Process.layerMemory`. The laws read it to peek at the table with no call and no span. */
export const registries = new WeakMap<object, Registry>();

/** Notes the registry under the service made over it, so the laws find it. */
export const remember = <S extends object>(service: S, registry: Registry): S => {
  registries.set(service, registry);

  return service;
};
