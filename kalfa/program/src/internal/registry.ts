import {
  Cause,
  Context,
  Equal,
  Deferred,
  Duration,
  Effect,
  ErrorReporter,
  Exit,
  Fiber,
  Option,
  Queue,
  Schema,
  Scope,
  Semaphore,
  Stream,
  type Tracer,
} from "effect";
import { SecureRandom } from "effect/crypto";

import type { Opened } from "../Journal.ts";
import { deliver as wrapped, type Metadata } from "../Step.ts";
import { classifyExit, isOwnFault, isTakenOver } from "./exit.ts";
import {
  type Answered,
  type Facts,
  keepOnExhaustion,
  noFacts,
  type Registrations,
  type Starting,
} from "./facts.ts";
import type { Feed } from "./feed.ts";
import { goesOnWith, readsWith, runtimeOf, startsFrom } from "./given.ts";
import { Guard, type GuardFor } from "./guard.ts";
import type { SaveErrors } from "./hostWork.ts";
import { isNewest } from "./journal.ts";
import type { LocalRestarts, Next, Remaining } from "./localRestart.ts";
import { Monitors, noproc } from "./monitors.ts";
import { hasArgs, runnableOf, snapshot } from "./parts.ts";
import { runProcess } from "./process.ts";
import {
  classOf,
  type Defect,
  type Down,
  type Ended,
  Exit as ExitMessage,
  type ExitSignal,
  Id,
  type Target,
  type Observed,
  type LinkAnswer,
  Name,
  NoProcess,
  SendConflict,
  type SendError,
  NotChild,
  type NotStarted,
  Pid,
  type Place,
  Ref,
  type StartAnswer,
  type Where,
} from "./schemas.ts";
import { EndOwner, type Hooks, Recipient, Writer } from "./self.ts";
import { type Change, turn } from "./serviceChange.ts";
import { type Arrival, land, traps } from "./signal.ts";
import { runSupervised, waitsOf } from "./supervise.ts";
import { reportable } from "./unread.ts";

/** Who calls: a process, by its name and its pid at the call, or the app when left out. */
interface Caller {
  readonly name: string;
  readonly pid: Pid;
  /** Whom the calling step acts for. */
  readonly source?: Metadata;
}

/** What every call that changes the table takes: the id whose first answer a repeat gets, and who calls. */
export interface CallOptions {
  readonly id: string;
  readonly caller?: Caller | undefined;
  /** A trusted host's stable owner for calls from its short, checked root inputs. */
  readonly root?: Id;
  /** Admission for a fresh start only. A repeat returns its first answer. */
  readonly beforeClaim?: Effect.Effect<void>;
}

export type StartOptions = CallOptions & {
  /** Leave an already_present result open to a fresh check under this same request. */
  readonly retryOnPending?: boolean;
};
export type Termination = CallOptions & {
  readonly signal?: "kill";
  /** Require this caller's original start request. An exact released start also satisfies a retry. */
  readonly startRequest?: string;
};

/** What a start takes, with its types erased: the public `ChildSpec` carries them. */
interface Child {
  readonly name: Name;
  readonly program: object;
  readonly args?: unknown;
  readonly shutdown?: Duration.Input | undefined;
  readonly role?: "flow" | "root";
  readonly room?: string;
  readonly version?: string;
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
  start: Starting;
  feed?: Feed;
  retired: Deferred.Deferred<void>;
  build: Schema.Json | undefined;
  readonly owner: string;
  readonly children: Entry[];
  final?: boolean;
  /** One of its own steps ended it, or ended the script it belongs to. */
  ending?: boolean;
  closed: boolean;
  released: boolean;
  exhausted: boolean;
  readonly program: string;
  life: Life;
  /** The child's input: only this package writes to it. */
  readonly mailbox: Queue.Queue<unknown, Cause.Done>;
  shutdown: Duration.Duration;
  /** Done once the child's run has ended, however it ended. */
  ended: Deferred.Deferred<void>;
  /** Outstanding cleanup after a failed write, or a retained root awaiting an explicit stop. */
  resume?: Effect.Effect<void>;
  /** It ran out of restarts and keeps its registration, so a saved approval can give it one more life. */
  held?: boolean;
  /** The run ended on a fault and left its registration in place. Only a final decision may finish it here. */
  lost?: Effect.Effect<void>;
  /** The host refused this start another life. It runs nothing and waits for its end. */
  halted?: boolean;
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
  /** A link made during replay exposes the boot pid even before its first ready fact. */
  linked?: Pid;
  /** Of a restored process: done once it is ready or ended. An open goes on before, while its cut step still runs. */
  readonly restored?: Effect.Effect<unknown>;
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
  resume?: () => number,
  id?: Id,
) => Stream.Stream<unknown, unknown>;

/** The memory place's input: its mailbox alone, where a send puts each message. */
const fromMailbox: Inputs = (_name, mailbox) => Stream.fromQueue(mailbox);

/** A checked registration, in the order in which its owner claimed it. */
export interface Saved {
  readonly start: Starting;
  readonly program: object;
  readonly args: unknown;
  readonly owner: string;
  readonly first: number | undefined;
  readonly held: boolean;
  readonly remaining?: Remaining;
  readonly selected?: boolean;
  /** The life a saved approval gives this job. */
  readonly next?: Next;
  /** It has no restart left until it gets past the step it runs again. */
  readonly spent?: boolean;
}

/** The memory place: the table of names, and what each call answers. */
export interface Registry {
  readonly place: Place;
  readonly start: (child: Child, options: StartOptions) => Effect.Effect<StartAnswer>;
  readonly terminate: (name: Target, options: Termination) => Effect.Effect<void, NotChild>;
  readonly whereis: (name: Name) => Effect.Effect<Option.Option<Where>>;
  /** Ties the caller's pid to the live pid of `name`, both ways, or answers `noproc` when it has none. */
  readonly link: (name: Name, caller: Caller) => Effect.Effect<LinkAnswer>;
  /** Unties the caller's pid and `pid`, both ways. */
  readonly unlink: (pid: Pid, caller: Caller) => Effect.Effect<void>;
  /** Sends an exit signal to `pid`, once per caller and id. A pid that is not live gets nothing. */
  readonly exit: (pid: Pid, signal: ExitSignal, options: CallOptions) => Effect.Effect<void>;
  readonly monitor: (name: Observed, options: MonitorOptions) => Effect.Effect<Ref>;
  readonly demonitor: (ref: Ref, options: { readonly caller: Caller }) => Effect.Effect<void>;
  /** Hands one message to `name`'s live process, or keeps it while a restart is owed; any other name fails `NoProcess`. */
  readonly verify?: Registry["send"];
  readonly send: (
    name: Name,
    message: unknown,
    options: CallOptions,
  ) => Effect.Effect<void, SendError>;
  /** The mailbox of a name that has a run, for the package's own writers. */
  readonly mailbox: (name: Name) => Queue.Enqueue<unknown, Cause.Done> | undefined;
  /** The pids linked to `pid`, or none once it ended: for the laws. */
  readonly linksOf: (pid: Pid) => ReadonlyArray<Pid> | undefined;
  /** How the name's last pid ended, or none while it is starting, live or down, or when nothing holds it. */
  readonly lastExit: (name: Name) => Exited | undefined;
}

export interface SignalRecipient {
  readonly name: Name;
  readonly id: Id;
  readonly pid: Pid;
  /** A guard decides whom this process's steps act for, so its messages say which operation they answer. */
  readonly guarded: boolean;
  readonly ready: Effect.Effect<void>;
  readonly arrive: (
    arrival: Arrival<Ended>,
    from: Pid | undefined,
    trap: (message: typeof ExitMessage.Type) => Effect.Effect<void>,
  ) => Effect.Effect<void>;
}

export interface Signals {
  readonly receive: (recipient: SignalRecipient) => Effect.Effect<void>;
  readonly controls: (local: {
    readonly requestOf: (options: CallOptions) => string;
    readonly lookup: (caller: Caller) => { readonly id: Id } | undefined;
    readonly watcherOf: (caller: Caller, target: Observed) => Effect.Effect<Id>;
    readonly linkerOf: (
      call: "program.link" | "program.unlink",
      caller: Caller,
    ) => Effect.Effect<Id>;
    readonly foreignRef: (caller: Caller, ref: Ref) => Effect.Effect<never>;
  }) => Pick<Registry, "monitor" | "demonitor" | "link" | "unlink" | "exit">;
}

/** The shutdown time when a child spec names none: five seconds, OTP's worker default. */
const SHUTDOWN: Duration.Input = "5 seconds";

/** Calls belong to the issuing process across pid changes. Raw callers have their own namespace. */
class Answers<A> {
  private readonly kept = new Map<string, A>();
  private readonly key: (options: CallOptions) => string;
  constructor(key: (options: CallOptions) => string) {
    this.key = key;
  }
  get(options: CallOptions) {
    return this.kept.get(this.key(options));
  }
  set(options: CallOptions, value: A) {
    this.kept.set(this.key(options), value);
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
  | { readonly _tag: "answered"; readonly exit: Exit.Exit<void, SendError> }
  | { readonly _tag: "wait"; readonly entry: Entry; readonly until: Deferred.Deferred<void> };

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
export const readsDown = (input: Schema.Top | undefined): boolean =>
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

/** Hooks for a host that keeps several checked executables under a name. */
export interface Installation {
  /**
   * Every service a process of this program holds beside the runtime's own parts. With it, a process inherits nothing from the call that
   * started it: its first start, each restart, a reopen, another version of it and its arguments all use this one answer.
   */
  readonly contextOf?: (program: object) => Context.Context<never>;
  /**
   * Called once, before any process starts, with what each program's code runs with outside its process: the answer above, and the clock, the
   * log and the like, but no `Process`, journal or supervisor. A service of the answer still does what it does. A host that shows a process keeps it, for `ProcessLedger.observation` to run
   * the program's outputs with. It can be asked once the registry is open.
   */
  readonly opened?: (given: (program: object) => Context.Context<never>) => void;
  readonly resolve: (start: Starting) => object | undefined;
  readonly waiting: ReadonlySet<Id>;
  readonly accepts: (start: Starting, program: object) => boolean;
  readonly build: (program: object | undefined) => Schema.Json | undefined;
}

/** A host with one version per program can use the trusted installation directly. */
export const buildOf = (
  program: object | undefined,
  installed?: ReadonlyMap<object, string | undefined>,
  installation?: Installation,
) => {
  if (installation) return installation.build(program);
  if (!program) return;
  const version = installed?.get(program);
  return version === undefined
    ? undefined
    : { registration: runnableOf(program).parts.name, version };
};

/**
 * The memory place: one table of names, changed under one lock, so a check and the start it leads to are one move. Each child runs in the
 * layer's scope, with the services of the call that started it but none of its step's, or with what its installation answers for its program,
 * and reads its mailbox. A start answers once the child is ready, or once its run ended before that; each call's first answer is kept by caller and id, so a repeat gets it and does nothing. A
 * send hands a message to a live name's mailbox, or a name owed a restart, wrapped as a delivery with no id, so the receiver mints its own.
 * Each life is told to `facts`: `started` once it is ready, before it is `live`, and `exited` once it ends, before its name does, for every
 * pid whose `started` was sent, kept or not.
 */
export const makeRegistry = (
  place: Place,
  facts: Facts = noFacts,
  inputs: Inputs = fromMailbox,
  registrations?: Registrations,
  adapter?: Signals,
  installed?: ReadonlyMap<object, string | undefined>,
  holdOnExhaustion?: (name: Name) => boolean,
  installation?: Installation,
  guardFor?: GuardFor,
  restarts?: LocalRestarts,
  saves: SaveErrors = { tooLarge: () => false, failed: () => false },
  joinChildren?: (
    owner: Starting,
    join: (child: Starting) => Effect.Effect<void>,
  ) => Effect.Effect<void>,
  /** Ends a start whose code is not installed, so it is not in this table. False when no such start waits. */
  endMissing: (
    target: Exclude<Target, Name>,
    request: string,
    action: "stop" | "kill",
  ) => Effect.Effect<boolean> = () => Effect.succeed(false),
) =>
  Effect.gen(function* () {
    const exclusive = installed !== undefined;
    const runtime = runtimeOf(yield* Effect.context());
    if (installation?.contextOf)
      installation.opened?.((program) => readsWith(installation, runtime, program));
    const workers = exclusive ? yield* Scope.make() : undefined;
    const scope = workers ?? (yield* Effect.scope);
    let detaching = false;
    if (workers)
      yield* Effect.addFinalizer((exit) => {
        detaching = true;
        return Scope.close(workers, exit);
      });
    const lock = yield* Semaphore.make(1);
    const locked = lock.withPermits(1);
    const table = new Map<Name, Entry>();
    /** Each job that became held here, for the host that may give it another life. */
    const held = yield* Queue.unbounded<Starting>();
    const hold = (entry: Entry) => {
      entry.held = true;
      if (exclusive) Queue.offerUnsafe(held, entry.start);
    };
    const pids = new Map<Pid, Linked>();
    const retired = new Set<Pid>();
    const lookup = (caller: Caller): Entry | undefined => {
      const found = pids.get(caller.pid)?.entry;
      return found?.start.process === caller.name ? found : undefined;
    };
    const ownerOf = ({ caller, root }: CallOptions) => {
      if (caller === undefined) return "app";
      const entry = lookup(caller);
      if (entry !== undefined) return entry.start.id;
      return root === undefined
        ? JSON.stringify(["raw", caller.name, caller.pid])
        : JSON.stringify(["root", root]);
    };
    const requestOf = (options: CallOptions) => JSON.stringify([ownerOf(options), options.id]);
    // Retain the original launch across a lost claim reply, including a failed reconciliation read.
    const pending = new Map<
      string,
      { proposal: Starting | Answered; child: Child; args: unknown }
    >();
    const starts = new Map<string, Effect.Effect<StartAnswer>>();
    const ends = new Answers<NotChild | { name: Name; id: Id }>(requestOf);
    const sends = new Answers<{
      name: Name;
      message: unknown;
      entry?: Entry;
      exit?: Exit.Exit<void, SendError>;
    }>(requestOf);
    const signals = new Answers<true>(requestOf);
    const watches = new Answers<Ref>(requestOf);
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
      trap: (message: typeof ExitMessage.Type) => Effect.Effect<void> = (message) =>
        Effect.asVoid(Queue.offer(entry.mailbox, message)),
    ): Effect.Effect<void> => {
      const landing = land(arrival, entry.traps);

      switch (landing._tag) {
        case "ignore":
          return Effect.void;
        case "trap":
          return trap(
            ExitMessage.make(
              from === undefined
                ? { reason: landing.reason }
                : { pid: from, reason: landing.reason },
            ),
          );
        case "end":
          return endNow(entry, landing.reason);
      }
    };
    /** End this run for a reason, which an earlier one keeps. Forked, never awaited: the run's own end takes the lock this holds. */
    const endNow = (entry: Entry, reason: Ended): Effect.Effect<void> =>
      Effect.suspend(() => {
        entry.stopping ??= reason;
        entry.closed = true;
        return entry.fiber === undefined
          ? Effect.void
          : Effect.asVoid(Effect.forkIn(Fiber.interrupt(entry.fiber), scope));
      });

    /**
     * The one place a pid's end is told, under the lock: the pid leaves the table, each pid linked to it is untied and gets the signal of its
     * end, and each monitor on it fires, in the order it was made. Its `exited` fact is told outside the lock, by `tellEnd`.
     */
    const exited = (entry: Entry, pid: Pid, reason: Ended): Effect.Effect<void> =>
      Effect.suspend(() => {
        const own = pids.get(pid);

        pids.delete(pid);
        retired.add(pid);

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

    /** An interrupted ending can be joined or resumed. Completed child stops are skipped on retry. */
    const complete = (entry: Entry, cleanup: Effect.Effect<void>) =>
      cleanup.pipe(
        Effect.onError((cause) =>
          Effect.suspend(() => {
            entry.resume = cleanup;
            return Deferred.failCause(entry.ended, cause);
          }),
        ),
        Effect.andThen(Deferred.succeed(entry.ended, undefined)),
        Effect.asVoid,
      );

    /** Forks the child's run under `name`, as `starting`, and settles the start's answer when it is ready or its run ends. */
    const launch = (
      child: Child,
      parent: Caller | undefined,
      owner: string,
      registration: Starting,
      args: unknown,
      answer: Deferred.Deferred<StartAnswer>,
      link: Tracer.AnySpan | undefined,
      saved?: {
        readonly registration: Saved;
        readonly parked: Deferred.Deferred<void>;
        readonly gate: Deferred.Deferred<void>;
      },
    ) =>
      Effect.gen(function* () {
        const { parts: original, policy } = runnableOf(child.program);
        const parts = saved?.registration.selected ? { ...original, init: undefined } : original;
        const mailbox = yield* Queue.make<unknown, Cause.Done>();
        const entry: Entry = {
          start: registration,
          retired: yield* Deferred.make<void>(),
          build: buildOf(child.program, installed, installation),
          owner,
          children: [],
          closed: false,
          released: false,
          exhausted: false,
          program: parts.name,
          life: { _tag: "starting" },
          mailbox,
          shutdown: Duration.millis(registration.shutdown),
          ended: yield* Deferred.make<void>(),
          fiber: undefined,
          traps: traps(parts.input),
          readsDown: readsDown(parts.input),
          current: undefined,
          asked: false,
          stopping: undefined,
          sent: undefined,
          ...(saved ? { restored: Effect.exit(Deferred.await(answer)) } : {}),
        };
        let ready = false;
        // The open that restores this process goes on from here.
        const parked = saved && Effect.asVoid(Deferred.succeed(saved.parked, undefined));
        const { journal, id } = registration;
        // The log position of this start's first `started` fact: the input of this start reads only what came after it.
        const since = yield* Deferred.make<Option.Option<number>>();
        const first = saved?.registration.first;
        if (first !== undefined) yield* Deferred.succeed(since, Option.some(first));
        let cursor = 0;

        /**
         * Tells the port that `pid` ended when it was published by a ready fact or a link during replay. A failure is reported and changes nothing: the life is over already,
         * and its name ends as it would have.
         */
        const tellEnd = (pid: Pid | undefined, reason: Ended, down = false): Effect.Effect<void> =>
          Effect.suspend(() => {
            if (pid === undefined || (entry.sent !== pid && entry.linked !== pid)) {
              return Effect.void;
            }

            entry.sent = undefined;
            delete entry.linked;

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

        let receiver: Fiber.Fiber<void> | undefined;
        let admitted: Deferred.Deferred<void> | undefined;
        // The last life whose ready fact is written.
        let live: Pid | undefined;
        // How often the next life repeated a step whose result was not saved.
        let repeats = 0;
        const stopReceiver = Effect.suspend(() => {
          const running = receiver;
          receiver = undefined;
          return running === undefined ? Effect.void : Fiber.interrupt(running);
        });
        const receive = (pid: Pid) =>
          Effect.gen(function* () {
            if (adapter === undefined) return;
            admitted = yield* Deferred.make<void>();
            receiver = yield* Effect.forkIn(
              adapter.receive({
                name: child.name,
                id,
                pid,
                guarded: guardFor !== undefined,
                ready: Deferred.await(admitted),
                arrive: (arrival, from, trap) =>
                  locked(
                    Effect.suspend(() =>
                      entry.current === pid && !entry.closed && table.get(child.name) === entry
                        ? deliver(entry, arrival, from, trap)
                        : Effect.void,
                    ),
                  ),
              }),
              scope,
            );
          });

        // Writes again after each outage the guard waits out. `ended` runs once the job's end is decided.
        const lasting = <A>(
          write: Effect.Effect<A, unknown>,
          patient: () => boolean,
          ended?: Effect.Effect<never>,
        ): Effect.Effect<A, unknown> =>
          Effect.catchCause(write, (cause) =>
            Effect.gen(function* () {
              const guard = yield* Guard;
              const next = guard ? yield* guard.unsaved(cause, patient()) : "failed";
              if (next === "again") return yield* lasting(write, patient, ended);
              return yield* next === "ended" && ended ? ended : Effect.failCause(cause);
            }),
          );
        const waits = registration.waits ?? waitsOf(policy);
        const local =
          registration.role === "root" && registration.version && restarts && waits
            ? ({
                get start() {
                  return entry.start;
                },
                get version() {
                  return entry.start.version!;
                },
                get waits() {
                  return entry.start.waits ?? waits;
                },
                remaining: saved?.registration.remaining,
                established: () => ready,
                save: (pid, reason, decision) =>
                  lasting(restarts.save(entry.start, pid, reason, decision), () => true).pipe(
                    Effect.andThen(
                      Effect.sync(() => {
                        entry.sent = undefined;
                      }),
                    ),
                    Effect.onError(ErrorReporter.report),
                    Effect.orDie,
                  ),
                resume: (pending) =>
                  lasting(restarts.resume(entry.start, pending), () => true).pipe(
                    Effect.onError(ErrorReporter.report),
                    Effect.orDie,
                  ),
              } satisfies NonNullable<Hooks["local"]>)
            : undefined;
        const { next, spent } = saved?.registration ?? {};
        const owed = local?.remaining?.pending ?? next;
        if (owed) entry.life = { _tag: "restarting", last: owed.last, reason: owed.reason };
        // What is held once its restarts ran out gets its next life from its host or a member, and that starts at its saved end.
        const held = keepOnExhaustion(registration, holdOnExhaustion);
        // Before it is ready in a new open there is no end to start from. It stays as it is saved, with its jobs, for the next open. A service that
        // never ran has nothing to keep, and its start is refused.
        const kept = () =>
          held &&
          saved !== undefined &&
          !ready &&
          (registration.role === "flow" || first !== undefined);
        let broke: Cause.Cause<unknown> | undefined;
        // A restored process whose cut step, or cut init, has not ended well yet.
        let unsettled = saved !== undefined;
        // Its restarts ran out, and that is saved as its end.
        let ownEnd = false;
        let opened: Opened | undefined;
        // The job's end is decided. End a life that was admitted but never became ready, then wait
        // for the consumer of that decision to finish this start.
        const halt = Effect.fnUntraced(function* (pid?: Pid) {
          yield* stopReceiver;
          yield* locked(
            Effect.suspend(() => {
              entry.halted = true;
              return pid === undefined ? Effect.void : exited(entry, pid, { _tag: "killed" });
            }),
          );
          yield* tellEnd(pid, { _tag: "killed" });
          if (entry.closed) return yield* Effect.interrupt;
          yield* (yield* Guard)?.parked ?? Effect.void;
          return yield* Effect.never;
        });
        // Nobody waits for a restart, or for a reopened job once its open has returned. Dying there
        // would leave a dead job that still takes sends, so such a life waits for storage.
        const patient = () =>
          ready ||
          owed !== undefined ||
          (saved !== undefined && Deferred.isDoneUnsafe(saved.parked));
        const admits = Effect.fnUntraced(function* (pid: Pid) {
          const guard = yield* Guard;
          return guard ? yield* guard.begin(pid, patient()) : true;
        });
        const hooks: Hooks = {
          opened: (place) => {
            opened = place;
          },
          broke: (cause) => {
            broke = cause;
          },
          // Asked once for each death. What fails after it, such as the save of the restart, is not that death.
          spared: (cause) => {
            // What was never ready has no end another life could start from, so it goes by the common rule.
            const spared = exclusive && !(held && ready) && !isOwnFault(saves, broke, cause);
            broke = undefined;
            return spared;
          },
          ...(local ? { local } : {}),
          ...(next ? { next: next.pid } : {}),
          ...(spent ? { spent } : {}),
          entered: parked,
          name: child.name,
          feed: (feed) => {
            entry.feed = feed;
          },
          journal,
          link,
          // Every life starts here, the first and each restart. The saved admission decides.
          begin: (pid) =>
            admits(pid).pipe(
              Effect.onError(() =>
                Effect.sync(() => {
                  // No other pid may try in its place. The start fails.
                  entry.closed = true;
                }),
              ),
              Effect.flatMap((admitted) => (admitted ? Effect.void : halt())),
              Effect.andThen(
                locked(
                  Effect.suspend(() => {
                    if (entry.closed) return Effect.interrupt;
                    entry.current = pid;
                    broke = undefined;
                    pids.set(pid, { entry, links: new Set() });
                    return Effect.void;
                  }),
                ),
              ),
              Effect.andThen(Effect.uninterruptible(receive(pid))),
            ),
          again: Effect.fnUntraced(function* (pid, cause, ran) {
            const guard = yield* Guard;
            if (!guard || live === pid || detaching || entry.closed || !patient()) return false;
            // Storage that takes no write cannot save a crash or an end either, so the life goes on. A
            // step that ran runs again then, so each repeat waits twice as long as the one before.
            const next = yield* guard.unsaved(cause, true, ran ? repeats : 0);
            if (next === "failed") return false;
            if (ran) repeats++;
            yield* stopReceiver;
            return next === "ended" ? yield* halt(pid) : true;
          }),
          stopping: (cause) =>
            detaching ||
            entry.closed ||
            kept() ||
            (saved !== undefined && !ready && !isOwnFault(saves, broke, cause)),
          resume: exclusive
            ? (revision) => {
                cursor = revision;
              }
            : undefined,
          ready: (pid) => {
            const write = Effect.suspend(() => {
              // Marked before the append: a life ended while the append is out, or after one that failed but was kept, still owes its end.
              entry.sent = pid;

              const fact = {
                _tag: "started" as const,
                id,
                pid,
                process: child.name,
                program: parts.name,
                ...(registration.parent === undefined ? {} : { parent: registration.parent }),
                place,
                journal,
              };
              return local && restarts && (first !== undefined || ready)
                ? Effect.map(restarts.publish(entry.start, fact), Option.some)
                : facts.started(fact);
            });
            // A decision after the admission refuses the ready fact. That is an end, not a crash.
            return lasting(write, patient, halt(pid)).pipe(
              Effect.catch((error) => {
                // No new pid may start while the first ready write remains unconfirmed.
                entry.closed = true;
                return Effect.die(error);
              }),
              Effect.tap((position) => Deferred.succeed(since, position)),
              Effect.andThen(
                locked(
                  Effect.suspend(() => {
                    ready = true;
                    live = pid;
                    // A step that died as it ran again ends its life only now.
                    unsettled &&= broke !== undefined;
                    repeats = 0;

                    return Effect.andThen(
                      move(entry, { _tag: "live", pid }),
                      Deferred.succeed(answer, { _tag: "started", id, pid }),
                    );
                  }),
                ),
              ),
              Effect.andThen(
                Effect.suspend(() =>
                  admitted === undefined ? Effect.void : Deferred.succeed(admitted, undefined),
                ),
              ),
              Effect.asVoid,
            );
          },
          // The pid ended on a defect: its reason is written now, before the policy is asked, and its end is told. Before its first ready
          // life a name stays `starting`, whatever its init's deaths and its policy's answers.
          down: (pid, reason) =>
            locked(
              Effect.gen(function* () {
                yield* Deferred.succeed(entry.retired, undefined);
                entry.retired = yield* Deferred.make<void>();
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
            ).pipe(
              Effect.andThen(stopReceiver),
              Effect.andThen(
                Effect.suspend(() => {
                  if (!local || !ready) return tellEnd(pid, reason, ready);
                  // `save` tells this end with its decision.
                  delete entry.linked;
                  return Effect.void;
                }),
              ),
            ),
          // The answer is written once the name has left `down`: a send that waited on the facts reads it next.
          decided: (pid, owed) =>
            locked(
              Effect.gen(function* () {
                if (!owed) ownEnd = true;
                const life = entry.life;

                if (life._tag !== "down" || life.last !== pid) {
                  return false;
                }

                entry.exhausted = !owed;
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
                moved && !local ? tellDecided({ _tag: owed ? "owed" : "ended", pid }) : Effect.void,
              ),
            ),
        };

        const endChildren = (pid: Pid | undefined) =>
          Effect.gen(function* () {
            if (entry.start.role !== "flow" && !entry.final && !entry.ending) return;
            const join = Effect.fnUntraced(function* (member: Entry) {
              const wait = yield* locked(
                Effect.gen(function* () {
                  if (
                    member.owner !== id ||
                    table.get(member.start.process) !== member ||
                    member.released
                  )
                    return false;
                  if (entry.final) member.final = true;
                  if (entry.ending) member.ending = true;
                  yield* ask(member, pid);
                  return true;
                }),
              );
              if (wait) yield* Deferred.await(member.ended);
            });
            if (entry.final && joinChildren)
              return yield* joinChildren(entry.start, (child) => {
                const member = entry.children.find((candidate) => candidate.start.id === child.id);
                return member ? join(member) : Effect.die(new Error("missing registered child"));
              });
            for (const member of entry.children.toReversed()) yield* join(member);
          });

        /** Nobody waits for a restored process once its open went on. So what ends it before its cut step is over is said here. */
        const tellFault = (exit: Exit.Exit<unknown, unknown>) =>
          Effect.suspend(() =>
            unsettled &&
            saved &&
            Deferred.isDoneUnsafe(saved.parked) &&
            Exit.isFailure(exit) &&
            // It goes on where its journal was opened again. A close or a kill only interrupts, and no reporter hears that.
            !isTakenOver(exit.cause)
              ? ErrorReporter.report(reportable(child.name, exit.cause))
              : Effect.void,
          );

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
        // This finalizer runs in the registry scope, also when a kill interrupts the parent.
        // Mark closing first. Join children without the lock so each can settle its own pid.
        const settle = (exit: Exit.Exit<unknown, unknown>): Effect.Effect<void> =>
          Effect.gen(function* () {
            yield* Deferred.succeed(entry.retired, undefined);
            // Losing the host or an uncertain write leaves the journal in charge of the step.
            if (
              exclusive &&
              (detaching ||
                (!entry.asked &&
                  !entry.stopping &&
                  !entry.exhausted &&
                  Exit.isFailure(exit) &&
                  ((saved !== undefined && !ready) || Cause.hasDies(exit.cause)) &&
                  // Another host may have opened the journal since: what runs there is not ended here.
                  (kept() ||
                    (!ownEnd && !isOwnFault(saves, broke, exit.cause)) ||
                    (opened !== undefined && !(yield* isNewest(opened))))))
            ) {
              entry.closed = true;
              yield* stopReceiver;
              if (entry.current !== undefined) pids.delete(entry.current);
              const failure = Exit.isFailure(exit)
                ? Cause.die(reportable(child.name, exit.cause))
                : Cause.interrupt();
              // The open goes on beside what is kept and is at fault itself.
              if (parked && kept() && Exit.isFailure(exit) && isOwnFault(saves, broke, exit.cause))
                yield* parked;
              yield* tellFault(exit);
              yield* Deferred.failCause(answer, failure);
              yield* Deferred.failCause(entry.ended, failure);
              if (!detaching)
                entry.lost = Effect.andThen(
                  Exit.isFailure(exit)
                    ? ErrorReporter.report(reportable(child.name, exit.cause))
                    : Effect.void,
                  settle(exit),
                );
              return;
            }
            yield* tellFault(exit);
            const reason = yield* locked(
              Effect.sync(() => {
                entry.closed = true;
                return reasonOf(exit);
              }),
            );
            yield* stopReceiver;
            const pid = entry.current;
            const last = entry.life;
            // A next life that never became ready leaves the name with its crashed pid.
            const waited =
              (last._tag === "down" || last._tag === "restarting") &&
              (pid === undefined || entry.sent !== pid)
                ? last
                : undefined;
            // Ended by its own step before this registry knew it to be ready. Its facts name the life that ends, which may be an earlier one.
            const fate =
              entry.ending && !ready && !waited && registrations
                ? (yield* registrations.life(registration).pipe(
                    // The end goes on without it, as it does when it cannot save its reason.
                    Effect.catchCause((cause) => Effect.as(ErrorReporter.report(cause), undefined)),
                  ))?.fate
                : undefined;
            if (reason._tag === "taken_over") yield* tellTakenOver(pid);
            else if (waited && entry.sent === waited.last)
              // The crash was not saved yet, so this end tells it.
              yield* tellEnd(waited.last, waited.reason);
            else if (fate?._tag === "live")
              yield* facts
                .exited(child.name, { _tag: "exited", pid: fate.pid, reason })
                .pipe(Effect.catchCause(ErrorReporter.report));
            else yield* tellEnd(pid, reason);
            yield* locked(
              Effect.gen(function* () {
                monitors.dropWatcher(entry);
                const before = entry.life;
                if (reason._tag === "taken_over") {
                  if (pid !== undefined) {
                    pids.delete(pid);
                    retired.add(pid);
                    entry.current = undefined;
                    yield* move(entry, { _tag: "taken_over", last: pid });
                  }
                } else {
                  if (pid !== undefined) yield* exited(entry, pid, reason);
                  if (ready) yield* move(entry, endOf(before, pid, reason));
                }
              }),
            );
            let outcome: StartAnswer = { _tag: "not_started", reason: notStarted(exit) };
            const cleanup = Effect.gen(function* () {
              if (reason._tag === "taken_over") return;
              if (ready && pid === undefined && entry.life._tag === "ended" && !entry.exhausted) {
                yield* tellDecided({ _tag: "ended", pid: entry.life.last });
              } else if ((entry.final || entry.ending) && waited && !entry.exhausted) {
                yield* tellDecided({ _tag: "ended", pid: waited.last });
              } else if (fate?._tag === "owed") {
                yield* tellDecided({ _tag: "ended", pid: fate.last });
              }
              yield* endChildren(pid);
              if (registrations !== undefined) {
                const saved = yield* Effect.orDie(
                  registrations.finish(registration, ready ? undefined : outcome),
                );
                if (saved !== undefined) outcome = saved;
              }
              entry.released = true;
              if (!ready) {
                if (table.get(child.name) === entry) table.delete(child.name);
                starts.set(registration.request, Effect.succeed(outcome));
              }
            });
            if (
              keepOnExhaustion(registration, holdOnExhaustion) &&
              entry.exhausted &&
              !entry.asked
            ) {
              entry.resume = cleanup;
              yield* Deferred.succeed(entry.ended, undefined);
              hold(entry);
            } else {
              // A storage error ends only this wait. An exact retry joins the same cleanup,
              // including a release that a subsequent stop may already have resumed.
              const recover = Effect.gen(function* () {
                const wait = yield* locked(
                  Effect.gen(function* () {
                    yield* ask(entry, pid);
                    return Deferred.await(entry.ended);
                  }),
                );
                yield* wait;
                return outcome;
              });
              yield* complete(entry, cleanup).pipe(
                Effect.onError(() =>
                  Effect.sync(() => {
                    if (!ready) starts.set(registration.request, recover);
                  }),
                ),
              );
            }
            if (!ready) yield* Deferred.succeed(answer, outcome);
          }).pipe(Effect.onError((cause) => Deferred.failCause(answer, cause)));

        const given = { args, hasArgs: hasArgs(parts) };
        const codec = parts.args === undefined ? undefined : Schema.toCodecJson(parts.args);
        const restore =
          codec === undefined
            ? undefined
            : Effect.suspend(() =>
                Schema.decodeUnknownEffect(codec)(structuredClone(registration.args)).pipe(
                  Effect.orDie,
                ),
              );
        const source = inputs(
          child.name,
          mailbox,
          Deferred.await(since),
          exclusive ? () => cursor : undefined,
          id,
        );
        // Failure of the owned Ledger reader is a storage fault. A repaired inbox
        // must still belong to this registration, just like a repaired journal.
        const input = exclusive ? Stream.orDie(source) : source;
        const run =
          policy === undefined
            ? runProcess(parts, given, input, hooks)
            : runSupervised(parts, given, input, policy, hooks, restore);

        const before = table.get(child.name);
        table.set(child.name, entry);
        const issuer =
          saved === undefined
            ? parent === undefined
              ? undefined
              : lookup(parent)
            : Array.from(table.values()).find((candidate) => candidate.start.id === owner);
        if (before?.held && before.start.id === id) {
          // The same job again: it keeps its children and its own place among its parent's.
          entry.children.push(...before.children);
          const place = issuer?.children.indexOf(before) ?? -1;
          if (place >= 0) issuer!.children[place] = entry;
        } else if (issuer && (guardFor || issuer.start.role === "flow"))
          issuer.children.push(entry);
        if (saved?.registration.held) {
          entry.resume = Effect.gen(function* () {
            if (registrations === undefined) return;
            yield* Effect.orDie(registrations.close(registration));
            yield* endChildren(undefined);
            yield* Effect.orDie(registrations.finish(registration, undefined));
            entry.released = true;
          });
          hold(entry);
          return;
        }
        const begin = saved === undefined ? Effect.void : Deferred.await(saved.gate);
        entry.fiber = yield* Effect.andThen(begin, Stream.runDrain(run)).pipe(
          Effect.provideService(Recipient, id),
          Effect.provideService(EndOwner, (reason) =>
            Effect.suspend(() => {
              // It waits and has nothing left to finish, so its close need not give it time.
              entry.shutdown = Duration.zero;
              return reason === undefined ? Effect.void : endOwner(entry, reason);
            }),
          ),
          Effect.provideService(
            Guard,
            guardFor?.({ name: registration.process, id }, parked ?? Effect.void, child.program),
          ),
          Effect.onExit((exit) => settle(exit).pipe(Effect.provideService(Writer, entry.build))),
          Effect.provideService(Writer, entry.build),
          // The fork takes this context whole, not merged onto the caller's, so none of the caller's step reaches the child.
          Effect.updateContext(startsFrom(installation, runtime, child.program)),
          Effect.forkIn(scope),
        );
      });

    const start = (child: Child, options: StartOptions): Effect.Effect<StartAnswer> =>
      Effect.gen(function* () {
        const link = Option.getOrUndefined(yield* Effect.option(Effect.currentSpan));
        const decide = locked(
          Effect.gen(function* () {
            const { caller } = options;
            const parent = caller === undefined ? undefined : lookup(caller);
            if (
              caller !== undefined &&
              (retired.has(caller.pid) || parent?.closed || (pids.has(caller.pid) && !parent))
            ) {
              return yield* Effect.die(new Error("the issuing process has ended"));
            }
            if (
              installed !== undefined &&
              (!installed.has(child.program) || installed.get(child.program) !== child.version)
            )
              return yield* Effect.die(new Error("the child is not installed"));
            const request = requestOf(options);
            const first = starts.get(request);
            if (first !== undefined) return first;
            const answer = yield* Deferred.make<StartAnswer>();
            const wait = Deferred.await(answer);
            const owner = ownerOf(options);
            const original = pending.get(request);
            const name = original?.child.name ?? child.name;
            const held = table.get(name);
            const prepare = Effect.gen(function* () {
              const previous = pending.get(request);
              if (previous !== undefined) return previous.proposal;
              if (options.beforeClaim) yield* options.beforeClaim;
              const parts = runnableOf(child.program).parts;
              const saved = yield* Effect.exit(
                snapshot(parts, child).pipe(
                  Effect.scoped,
                  Effect.updateContext(startsFrom(installation, runtime, child.program)),
                ),
              );
              const id = Id.make(SecureRandom.uuidV4Unsafe());
              if (Exit.isFailure(saved)) {
                const proposal: Answered = {
                  _tag: "answered",
                  id,
                  process: name,
                  request,
                  answer: { _tag: "not_started", reason: notStarted(saved) },
                };
                pending.set(request, {
                  proposal,
                  child: { name, program: child.program },
                  args: undefined,
                });
                return proposal;
              }
              const issuer = parent?.start.id ?? options.root;
              const waits =
                restarts && child.role === "root" && child.version
                  ? waitsOf(runnableOf(child.program).policy)
                  : undefined;
              const registration: Starting = {
                ...(waits ? { waits } : {}),
                _tag: "starting",
                id,
                process: child.name,
                program: parts.name,
                request,
                place,
                journal: child.name + "#" + id,
                shutdown: Duration.toMillis(Duration.fromInputUnsafe(child.shutdown ?? SHUTDOWN)),
                ...saved.value.fields,
                ...(child.role === undefined ? {} : { role: child.role }),
                ...(child.room === undefined ? {} : { room: child.room }),
                ...(child.version === undefined ? {} : { version: child.version }),
                ...(caller === undefined
                  ? {}
                  : {
                      parent: {
                        process: caller.name,
                        pid: caller.pid,
                        ...(issuer === undefined ? {} : { id: issuer }),
                      },
                    }),
              };
              if (installation && !installation.accepts(registration, child.program)) {
                const proposal: Answered = {
                  _tag: "answered",
                  id,
                  process: name,
                  request,
                  answer: {
                    _tag: "not_started",
                    reason: { _tag: "error", class: "InvalidProgram" },
                  },
                };
                pending.set(request, { proposal, child, args: undefined });
                return proposal;
              }
              pending.set(request, {
                proposal: registration,
                child: { name, program: child.program },
                args: saved.value.value,
              });
              return registration;
            });
            const decision =
              registrations === undefined
                ? yield* prepare
                : yield* Effect.orDie(
                    registrations.claim(name, request, prepare, options.retryOnPending),
                  ).pipe(
                    Effect.provideService(
                      Writer,
                      buildOf(original?.child.program ?? child.program, installed, installation),
                    ),
                  );
            if (decision._tag === "waiting")
              return Effect.andThen(decision.wake, start(child, options));
            const launchable = pending.get(request);
            pending.delete(request);
            if (decision._tag !== "starting") {
              const previous = decision._tag === "answered" ? decision.answer : decision;
              yield* Deferred.succeed(answer, previous);
              if (previous._tag !== "already_present") starts.set(request, wait);
              return wait;
            }
            if (
              registrations === undefined &&
              held !== undefined &&
              !held.released &&
              held.life._tag !== "taken_over"
            ) {
              const occupied: StartAnswer =
                held.life._tag === "live" && !held.closed
                  ? { _tag: "already_started", id: held.start.id, pid: held.life.pid }
                  : { _tag: "already_present", id: held.start.id };
              yield* Deferred.succeed(answer, occupied);
              if (!options.retryOnPending || occupied._tag !== "already_present")
                starts.set(request, wait);
              return wait;
            }
            if (launchable === undefined) return yield* Effect.die(new Error("no launch proposal"));
            yield* launch(launchable.child, caller, owner, decision, launchable.args, answer, link);
            starts.set(request, wait);
            return wait;
          }),
        );
        const answer = yield* Fiber.join(yield* Effect.forkIn(decide, scope));
        return yield* answer;
      });

    /**
     * End the process that started `entry`, for a reason one of its steps found. A process that is already ending keeps the end it has, whoever
     * decided it and whether or not this registry heard of it yet: released, asked, final and lost ones are all closed, and a held one has no run.
     */
    const endOwner = (entry: Entry, reason: Defect) =>
      locked(
        Effect.gen(function* () {
          const owner = Array.from(table.values()).find((one) => one.start.id === entry.owner);
          if (!owner || owner.closed || owner.resume) return;
          const life = registrations && (yield* Effect.orDie(registrations.life(owner.start)));
          if (life?.closing || life?.stopping) return;
          owner.ending = true;
          yield* endNow(owner, reason);
        }),
      );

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

    /** `source` is the saved operation behind a decided end, so a guard can read whom the last step acts for. */
    const ask = (entry: Entry, from: Pid | undefined, signal?: "kill", source: Metadata = {}) =>
      Effect.gen(function* () {
        if (entry.released) return;
        if (entry.final && entry.lost !== undefined) {
          if (registrations !== undefined) yield* Effect.orDie(registrations.close(entry.start));
          const settle = entry.lost;
          delete entry.lost;
          entry.ended = yield* Deferred.make<void>();
          entry.asked = true;
          yield* Effect.forkIn(settle, scope);
          return;
        }
        if (entry.resume !== undefined) {
          const cleanup = entry.resume;
          delete entry.resume;
          entry.ended = yield* Deferred.make<void>();
          entry.asked = true;
          yield* Effect.forkIn(complete(entry, cleanup), scope);
          return;
        }
        if (keepOnExhaustion(entry.start, holdOnExhaustion) && entry.exhausted) entry.asked = true;
        if (isOver(entry.life) || (entry.closed && !signal)) return;
        if (!entry.closed && registrations !== undefined)
          yield* Effect.orDie(registrations.close(entry.start));
        // Kill may overtake a graceful stop already waiting on this life.
        if (signal === "kill") {
          entry.asked = true;
          return yield* deliver(entry, { _tag: "exit", signal }, from);
        }
        entry.closed = true;
        entry.asked = true;
        if (entry.life._tag === "live" && entry.traps) {
          yield* deliver(entry, { _tag: "exit", signal: "shutdown" }, from, (message) =>
            Effect.asVoid(Queue.offer(entry.mailbox, wrapped(message, { metadata: source }))),
          );
        }
        yield* Queue.end(entry.mailbox);
        const waiting =
          entry.halted || entry.life._tag === "down" || entry.life._tag === "restarting";
        yield* Effect.forkIn(
          waiting && entry.fiber !== undefined ? Fiber.interrupt(entry.fiber) : stop(entry),
          scope,
        );
      }).pipe(Effect.provideService(Writer, entry.build));

    const terminate = (target: Target, options: Termination): Effect.Effect<void, NotChild> =>
      Effect.gen(function* () {
        // Bind the request to its first target, while allowing a transient write failure to be retried.
        const wait = yield* locked(
          Effect.gen(function* () {
            let first = ends.get(options);
            if (first === undefined) {
              const name = typeof target === "string" ? target : target.name;
              const entry = table.get(name);
              const request =
                options.startRequest === undefined
                  ? undefined
                  : requestOf({ ...options, id: options.startRequest });
              if (
                entry &&
                entry.owner === ownerOf(options) &&
                (typeof target === "string" || entry.start.id === target.id) &&
                (request === undefined || entry.start.request === request)
              ) {
                first = { name, id: entry.start.id };
              } else if (
                typeof target !== "string" &&
                request !== undefined &&
                registrations &&
                ((yield* Effect.orDie(registrations.released(name, target.id, request, place))) ||
                  (yield* endMissing(target, request, options.signal ?? "stop")))
              ) {
                // Recovery has no in-memory end answer. A matching release proves
                // this start ended even when a successor already owns the name.
                first = { name, id: target.id };
              } else first = new NotChild({ process: name });
              ends.set(options, first);
            }
            if (first instanceof NotChild) return yield* first;
            const bound = table.get(first.name);
            if (bound?.start.id !== first.id) return Effect.void;
            yield* Effect.uninterruptible(ask(bound, options.caller?.pid, options.signal));
            return Deferred.await(bound.ended);
          }),
        );
        return yield* wait;
      });

    const whereis = (name: Name): Effect.Effect<Option.Option<Where>> =>
      Effect.sync(() => {
        const entry = table.get(name);

        return entry?.life._tag === "live" && (!exclusive || !entry.closed)
          ? Option.some({ id: entry.start.id, pid: entry.life.pid, place, program: entry.program })
          : Option.none();
      });

    /** The caller's own pid in the table: a caller this place does not run, such as a raw run call, is a defect. */
    const noCaller = (call: string, caller: Caller) =>
      Effect.die(new Error(`${call}: ${caller.name} is not a process this place runs`));
    const ownOf = (call: string, caller: Caller): Effect.Effect<Linked> => {
      const own = pids.get(caller.pid);

      return own === undefined ? noCaller(call, caller) : Effect.succeed(own);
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

    const watcherOf = (caller: Caller, observed: Observed) =>
      Effect.gen(function* () {
        const name = typeof observed === "string" ? observed : observed.name;
        const watcher = lookup(caller);

        if (watcher === undefined) {
          return yield* Effect.die(
            new Error(
              `program ${caller.name}: a process with no name in the table cannot monitor ${name}`,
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

        return watcher;
      });
    const foreignRef = (caller: Caller, ref: Ref) =>
      Effect.die(
        new Error(`process ${caller.name} cannot stop monitor ${ref}: another process made it`),
      );

    /**
     * Binds a monitor to the live pid of `name`, for the caller's start of its name, or, with no live pid, puts `noproc` in the caller's mailbox
     * at once. A caller with no name in the table, a raw run call, or whose program cannot read a down message dies here, where the mistake is.
     */
    const monitor = (observed: Observed, options: MonitorOptions): Effect.Effect<Ref> =>
      locked(
        Effect.gen(function* () {
          const name = typeof observed === "string" ? observed : observed.name;
          const first = watches.get(options);

          if (first !== undefined) {
            return first;
          }

          const watcher = yield* watcherOf(options.caller, observed);
          const ref = yield* mintRef;
          const target = table.get(name);

          watches.set(options, ref);

          if (
            target?.life._tag === "live" &&
            (typeof observed === "string" || observed.pid === target.life.pid)
          ) {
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
            ? foreignRef(options.caller, ref)
            : Effect.void;
        }),
      );

    /** One try of a send, under the lock: the first answer of its caller and id, a wait on a `down` name, or a new answer, kept. */
    const trySend = (
      name: Name,
      message: unknown,
      options: CallOptions,
      expected?: Entry,
    ): Effect.Effect<Tried> =>
      locked(
        Effect.gen(function* () {
          const first = sends.get(options);

          if (first && (first.name !== name || !Equal.equals(first.message, message)))
            return {
              _tag: "answered",
              exit: Exit.fail(new SendConflict({ process: name })),
            } as const;
          if (first?.exit) return { _tag: "answered", exit: first.exit } as const;
          const entry = table.get(name);
          const original = first ?? {
            name,
            message: Schema.is(Schema.Json)(message) ? structuredClone(message) : message,
          };
          const matches = entry === (first?.entry ?? expected ?? entry);
          if (matches && entry?.life._tag === "down") {
            sends.set(options, { ...original, entry });
            return { _tag: "wait", entry, until: entry.life.answered } as const;
          }

          const owed = entry?.life._tag === "live" || entry?.life._tag === "restarting";
          // A mailbox already ended, by `terminateChild`, takes nothing.
          const offered =
            entry !== undefined &&
            matches &&
            !entry.closed &&
            owed &&
            (yield* Queue.offer(entry.mailbox, wrapped(original.message, {})));
          const exit: Exit.Exit<void, SendError> = offered
            ? Exit.void
            : Exit.fail(new NoProcess({ process: name }));

          sends.set(options, { name, message: original.message, exit });

          return { _tag: "answered", exit } as const;
        }),
      );

    const send = (
      name: Name,
      message: unknown,
      options: CallOptions,
      expected?: Entry,
    ): Effect.Effect<void, SendError> =>
      Effect.flatMap(trySend(name, message, options, expected), (tried) =>
        tried._tag === "answered"
          ? tried.exit
          : Effect.andThen(Deferred.await(tried.until), send(name, message, options, tried.entry)),
      );

    const verify: Registry["send"] = (name, message, options) =>
      locked(
        Effect.suspend(() => {
          const first = sends.get(options);
          if (!first?.exit) return Effect.die(new Error("missing send answer"));
          if (first.name !== name || !Equal.equals(first.message, message))
            return Effect.fail(new SendConflict({ process: name }));
          return first.exit;
        }),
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
      ...(adapter === undefined ? { verify } : {}),
      mailbox: (name) => table.get(name)?.mailbox,
      linksOf: (pid) => {
        const linked = pids.get(pid);

        return linked === undefined ? undefined : [...linked.links];
      },
      lastExit,
    };

    // Reserve the whole table and ownership graph before any recovered step can call another process.
    const restore = Effect.fnUntraced(function* (saved: readonly Saved[]) {
      const gate = yield* Deferred.make<void>();
      const waits: Effect.Effect<unknown>[] = [];
      for (const item of saved) {
        const { start, program, args, owner } = item;
        const parked = yield* Deferred.make<void>();
        const answer = yield* Deferred.make<StartAnswer>();
        yield* launch(
          { name: start.process, program },
          undefined,
          owner,
          start,
          args,
          answer,
          undefined,
          { registration: item, gate, parked },
        );
        if (!item.held && !item.remaining?.pending && !item.next) {
          const wait = Deferred.await(answer);
          if (item.first === undefined) starts.set(start.request, wait);
          // Until all of its own is read and checked, never for what its code asks of others.
          waits.push(Effect.raceFirst(wait, Deferred.await(parked)));
        }
      }
      yield* Deferred.succeed(gate, undefined);
      yield* Effect.all(waits, { concurrency: "unbounded", discard: true });
    });

    /** Give a held job the life its approval names. `load` reads that approval under the lock. False: there is nothing to give. */
    const revive = <E, R>(start: Starting, load: Effect.Effect<Saved | undefined, E, R>) =>
      locked(
        Effect.gen(function* () {
          const entry = table.get(start.process);
          if (
            !entry?.held ||
            !entry.resume ||
            entry.start.id !== start.id ||
            entry.asked ||
            entry.final ||
            detaching
          )
            return false;
          const registration = yield* load;
          if (!registration?.next) return false;
          const gate = yield* Deferred.make<void>();
          yield* Deferred.succeed(gate, undefined);
          yield* launch(
            { name: start.process, program: registration.program },
            undefined,
            registration.owner,
            registration.start,
            registration.args,
            yield* Deferred.make<StartAnswer>(),
            undefined,
            { registration, gate, parked: yield* Deferred.make<void>() },
          );
          return true;
        }),
      );

    // The host supplies a registration from the committed operation. Read it again
    // while holding the registry lock. Join cleanup only after releasing the lock.
    const finish = <E>(
      start: Starting,
      check: Effect.Effect<boolean, E>,
      action: "stop" | "kill",
      source?: Metadata,
    ) =>
      Effect.gen(function* () {
        const wait = yield* locked(
          Effect.gen(function* () {
            const entry = table.get(start.process);
            if (
              !entry ||
              entry.released ||
              entry.start.id !== start.id ||
              entry.start.request !== start.request ||
              entry.start.parent?.id !== start.parent?.id ||
              !(yield* check)
            )
              return Effect.void;
            entry.final = true;
            if (!entry.asked || entry.resume || entry.lost)
              yield* Effect.uninterruptible(
                ask(entry, undefined, action === "kill" ? "kill" : undefined, source),
              );
            return Deferred.await(entry.ended);
          }),
        );
        yield* wait;
      });

    const registered = (caller: Caller) => {
      const entry = lookup(caller);
      return entry && !entry.closed && entry.current === caller.pid ? entry.start.id : undefined;
    };
    const change = Effect.fnUntraced(function* (request: Change) {
      const held = table.get(request.name);
      // Its cut step ends first, as the step of a running service does. A close or an end lets this go on too.
      if (held?.life._tag === "starting" && held.start.id === request.id && held.restored)
        yield* held.restored;
      const found = yield* locked(
        Effect.sync(() => {
          const entry = table.get(request.name);
          if (
            !entry?.feed ||
            entry.closed ||
            entry.life._tag !== "live" ||
            entry.start.role !== "root" ||
            entry.start.id !== request.id ||
            entry.start.version !== request.from ||
            installed?.get(request.program) !== request.to
          )
            return;
          const { parts, policy } = runnableOf(request.program);
          const build = buildOf(request.program, installed, installation);
          const waits = waitsOf(policy);
          if (
            !waits ||
            !build ||
            parts.name !== entry.program ||
            traps(parts.input) !== entry.traps ||
            readsDown(parts.input) !== entry.readsDown ||
            !installation?.accepts({ ...entry.start, version: request.to }, request.program)
          )
            return;
          return {
            entry,
            waits,
            pid: entry.life.pid,
            build,
            feed: entry.feed,
            retired: entry.retired,
          };
        }),
      );
      if (!found) return false;
      const { entry, waits, pid, build, feed, retired } = found;
      const done = yield* Deferred.make<boolean>();
      const current = () =>
        !detaching &&
        !entry.closed &&
        entry.current === pid &&
        entry.start.version === request.from;
      // Never hold the table lock over a queued offer, a handler or a Ledger call.
      const offered = feed.offer({
        _tag: "change",
        run: Effect.fnUntraced(function* (life, parts, opened, model, spentRetry) {
          if (life !== pid || !current()) {
            yield* Deferred.succeed(done, false);
            return;
          }
          const next = yield* turn(
            request,
            entry.start,
            waits,
            spentRetry,
            build,
            goesOnWith(installation, runtime, request.program),
            current,
            pid,
            parts,
            opened,
            model,
          ).pipe(
            Effect.onError(() =>
              Effect.sync(() => {
                entry.closed = true;
              }),
            ),
          );
          if (next) {
            entry.start = { ...entry.start, version: request.to, waits };
            entry.build = build;
          }
          yield* Deferred.succeed(done, true);
          return next;
        }),
      });
      return yield* Effect.raceFirst(
        Effect.flatMap(offered, (ok) => (ok ? Deferred.await(done) : Effect.succeed(false))),
        Effect.as(Deferred.await(retired), false),
      );
    });
    if (adapter === undefined)
      return { ...registry, restore, registered, change, finish, revive, held };
    return {
      ...registry,
      change,
      finish,
      revive,
      held,
      restore,
      registered,
      ...adapter.controls({
        requestOf,
        lookup: (caller) => lookup(caller)?.start,
        foreignRef,
        watcherOf: (caller, target) =>
          Effect.map(watcherOf(caller, target), (entry) => entry.start.id),
        linkerOf: (call, caller) =>
          Effect.suspend(() => {
            const entry = lookup(caller);
            if (!entry) return noCaller(call, caller);
            if (call === "program.link" && entry.sent !== caller.pid) entry.linked = caller.pid;
            return Effect.succeed(entry.start.id);
          }),
      }),
    };
  });

/** The registry under each `Process` service made by `Process.layerMemory`. The laws read it to peek at the table with no call and no span. */
export const registries = new WeakMap<object, Registry>();

/** Notes the registry under the service made over it, so the laws find it. */
export const remember = <S extends object>(service: S, registry: Registry): S => {
  registries.set(service, registry);

  return service;
};
