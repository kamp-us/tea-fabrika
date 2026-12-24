/**
 * Processes on the Ledger: every child of one place run as `Process.layerMemory` runs them, with the facts of each life kept on the Ledger, so
 * every place on the same ledger finds every process, and each process's input read from its inbox stream.
 *
 * **Details**
 *
 * Each life of a process name gets its facts on the stream `processes/<process name>`: `started` once it is ready, with its pid, process name,
 * program, parent, place and journal key, and `exited` once it ends, with its pid and exit reason. A supervised death writes `exited` with
 * `down`, then `owed` when its policy says yes or `ended` when it says no or the name is stopped while down or owed. A fact's id is its tag
 * and its pid, so a fact sent twice is kept once. `whereis` folds the name's stream on every call, so each place answers alike, and
 * `readRegistry` lists every stream under `processes/`. Time and sender are never fields: the entry says them. A Ledger failure is
 * `ProgramUnavailable`, with the failure as its `reason`, never tried again: a `started` that fails ends that life, an `exited` that fails is
 * reported and changes nothing. Each process reads `inbox/<process name>` as its input, and `send` appends to it (see `InboxLedger`).
 */
import {
  EntryId,
  Failure,
  type Ledger,
  RemoteLedger,
  RevisionConflict,
  TooBig,
} from "@kalfa/ledger";
import {
  Cause,
  Context,
  Duration,
  Exit,
  Effect,
  ErrorReporter,
  Layer,
  Option,
  Queue,
  Result,
  Schema,
  Scope,
  Stream,
} from "effect";

import * as facts from "./internal/facts.ts";
import { abandon, Guard } from "./internal/guard.ts";
import {
  appendFact,
  inboxOf,
  processesOf,
  readFacts,
  unavailable,
} from "./internal/ledgerFacts.ts";
import { readerOn, sendOn } from "./internal/ledgerInbox.ts";
import { localRestarts, settlements } from "./internal/ledgerLocalRestart.ts";
import { recoverable } from "./internal/ledgerRecovery.ts";
import {
  registrations,
  publishReady,
  type InstallationGuard,
} from "./internal/ledgerRegistration.ts";
import { registration } from "./internal/ledgerRegistrationFacts.ts";
import { signalsOn } from "./internal/ledgerSignals.ts";
import { runnableOf } from "./internal/parts.ts";
import { type CallOptions, type Installation, makeRegistry } from "./internal/registry.ts";
import {
  type Defect,
  Id,
  Name,
  NoProcess,
  Pid,
  Place,
  type SendError,
} from "./internal/schemas.ts";
import { EndOwner, Recipient, selfIn, UseKey, Writer } from "./internal/self.ts";
import type { Change } from "./internal/serviceChange.ts";
import { timerBufferIn } from "./internal/step.ts";
import { PROCESSES } from "./internal/streams.ts";
import type { Journal } from "./Journal.ts";
import {
  ProgramUnavailable,
  Settings as JournalSettings,
  defaults as journalDefaults,
} from "./JournalLedger.ts";
import { Process, serviceOver, type ChildSpec, type RequirementsOf } from "./Process.ts";
import type { Any, Declaration } from "./Program.ts";
import type { Supervisor } from "./Supervisor.ts";

/**
 * A process's facts stream: the kind first, then the process name whole.
 *
 * @category constructors
 */
export const streamOf = processesOf;

/**
 * Schema for a `started` fact: a life is ready.
 *
 * @category models
 */
export const Started = facts.Started;

/**
 * A live service selected a new program version between messages.
 *
 * @category models
 */
export const Selected = facts.Selected;

/**
 * Schema for an `exited` fact: a life ended, and how; `down` when it died of a defect and its policy has not answered yet.
 *
 * @category models
 */
export const Exited = facts.Exited;

/**
 * Schema for an `owed` fact: the restart policy answered yes after a pid, so a restart is owed.
 *
 * @category models
 */
export const Owed = facts.Owed;

/**
 * Schema for an `ended` fact: the name ended with no live pid after a pid, as its policy said no or it was stopped while down or owed.
 *
 * @category models
 */
export const Ended = facts.EndedFact;

/**
 * Schema for a `taken_over` fact: the pid's journal was opened again elsewhere, so the name is no longer live here. It is no `exited`: no
 * link, monitor or port hears it.
 *
 * @category models
 */
export const TakenOver = facts.TakenOverFact;

/**
 * Schema for one fact on a facts stream: `started`, `exited`, `owed`, `ended` or `taken_over`.
 *
 * @category models
 */
export const Fact = facts.Fact;

/**
 * Schema for one live process, as the registry lists it: its process name, pid, place and program's name.
 *
 * @category models
 */
export const Registered = Schema.Struct({
  id: Schema.optionalKey(Id),
  process: Name,
  pid: Pid,
  place: Place,
  program: Schema.String,
});

/**
 * One live process, the type of {@link Registered}.
 *
 * @category models
 */
export type Registered = typeof Registered.Type;

/**
 * Schema for the layer's settings, each duration text: `recheck`, how long a process's inbox reader goes with no wake before it reads again,
 * and `answer`, how long a send to a down name waits for its restart policy's answer before it fails `NoProcess`.
 *
 * @category models
 */
export const Settings = Schema.Struct({
  recheck: Schema.DurationFromString,
  answer: Schema.DurationFromString,
});

export type Settings = typeof Settings.Type;

/**
 * The settings an app that names none gets: ten seconds each.
 *
 * @category constants
 */
export const defaults: (typeof Settings)["Encoded"] = {
  recheck: "10 seconds",
  answer: "10 seconds",
};

const decodeDuration = Schema.decodeUnknownOption(Schema.DurationFromString);

/** One setting decoded, or a defect that names it: settings are read when the layer is built, never on first use. */
const setting = (key: keyof typeof defaults, text: string): Effect.Effect<Duration.Duration> =>
  Option.match(decodeDuration(text), {
    onNone: () =>
      Effect.die(
        new Error(
          `ProcessLedger.layer: the setting ${key} must be duration text, and ${JSON.stringify(text)} is not`,
        ),
      ),
    onSome: Effect.succeed,
  });

/** The live process of a name, folded from its facts stream. */
const whereisOn = (ledger: RemoteLedger["Service"], name: Name) =>
  Effect.map(readFacts(ledger, name), (read) => facts.whereisFrom(read.facts));

/**
 * Every child in this place, run as `Process.layerMemory` runs them, with the facts of each life on the Ledger and each child's input read
 * from its inbox stream. `whereis` folds the name's facts stream, so every place on the ledger answers alike; `send` folds it too and appends
 * to the inbox. A Ledger failure there dies with `ProgramUnavailable`. The place is required, since two apps on one ledger must not share one;
 * `recheck` and `answer` are duration text, ten seconds each when left out, and one that does not read dies when the layer is built.
 *
 * @category layers
 */
export const layer = (
  options: { readonly place: Place; readonly conflicts?: number } & Partial<
    (typeof Settings)["Encoded"]
  >,
): Layer.Layer<Process, never, RemoteLedger> =>
  Layer.effect(
    Process,
    Effect.gen(function* () {
      const settings = {
        recheck: yield* setting("recheck", options.recheck ?? defaults.recheck),
        answer: yield* setting("answer", options.answer ?? defaults.answer),
      };
      const ledger = yield* RemoteLedger;
      const { conflicts } = yield* Schema.decodeUnknownEffect(JournalSettings)({
        conflicts: options.conflicts ?? journalDefaults.conflicts,
      }).pipe(Effect.orDie);
      const registry = yield* makeRegistry(
        options.place,
        {
          started: (fact) => publishReady(ledger, fact),
          exited: (process, fact) => appendFact(ledger, process, fact),
          decided: (process, fact) => appendFact(ledger, process, fact),
        },
        readerOn(ledger, settings),
        registrations(ledger, conflicts),
        signalsOn(
          ledger,
          settings.recheck,
          Effect.provideService(readRegistry, RemoteLedger, ledger),
        ),
      );

      return serviceOver(
        registry,
        (name) => Effect.orDie(whereisOn(ledger, name)),
        sendOn(ledger, settings),
      );
    }),
  );

const decodeName = Schema.decodeUnknownOption(Name);

/**
 * Every live process on the ledger: lists the streams under `processes/`, folds each, and gives them sorted by process name. A stream whose name
 * is no process name, or that holds an entry no fact reads or a `started` of another process, dies with an `Error` that names it.
 *
 * @category reads
 */
export const readRegistry: Effect.Effect<
  ReadonlyArray<Registered>,
  ProgramUnavailable,
  RemoteLedger
> = Effect.gen(function* () {
  const ledger = yield* RemoteLedger;
  const streams = yield* unavailable(Stream.runCollect(ledger.streams(PROCESSES)));
  const live: Array<Registered> = [];

  for (const stream of streams) {
    const process = yield* Option.match(decodeName(stream.slice(PROCESSES.length)), {
      onNone: () =>
        Effect.die(new Error(`the stream ${stream} is under ${PROCESSES} but names no process`)),
      onSome: Effect.succeed,
    });
    const where = facts.whereisFrom((yield* readFacts(ledger, process, stream)).facts);

    if (Option.isSome(where)) {
      live.push({ process, ...where.value });
    }
  }

  return live.toSorted((a, b) => (a.process < b.process ? -1 : a.process > b.process ? 1 : 0));
});

export type { ChildSpec, RequirementsOf } from "./Process.ts";
export { Recipient } from "./internal/self.ts";
export { hostWork } from "./internal/hostWork.ts";

/** Read a copy of the original delivery from the private step context. */
export const currentDelivery = Effect.contextWith((context: Context.Context<never>) => {
  const self = selfIn(context);
  return Effect.succeed(
    self?.source && self.delivery
      ? { name: Name.make(self.name), id: self.delivery, metadata: structuredClone(self.source) }
      : undefined,
  );
});

/**
 * Who the running body acts for, for a host that answers its calls: its registration, its delivery, and the sender whose access counts. A
 * step acts for the sender of its delivery. An init has no delivery, so under an installed guard it acts for the sender whose message
 * started it, read from the exact saved start. `call` says which of the body's equal requests one is, the same again when the body runs
 * again: the key of the tool use it is made in, or its number among them. None outside a body, or in an init with no guard.
 */
export const acting = Effect.contextWith((context: Context.Context<never>) =>
  Effect.gen(function* () {
    const guard = yield* Guard;
    const id = yield* Recipient;
    const use = yield* UseKey;
    const self = selfIn(context);
    const buffer = timerBufferIn(context);
    const call = (request: string) => use ?? String(buffer?.count(request) ?? 1);
    if (self?.source && self.delivery && id)
      return {
        job: { name: Name.make(self.name), id },
        delivery: self.delivery as string,
        init: false,
        metadata: structuredClone(self.source),
        call,
      };
    if (!guard || buffer?.body !== "init") return undefined;
    const metadata = yield* guard.timer(Effect.succeed("init"));
    return { job: guard.owner, delivery: "init", init: true, metadata, call };
  }),
);
export { deny } from "./internal/guard.ts";
/**
 * End the process that started the running one, for this reason, as a defect of it: a script, from inside a call of its step. A stop, a kill
 * or an end that came first keeps its own reason. With no reason, only wait for the end that is already coming. The caller never goes on.
 */
export const endFlow = (reason?: Defect): Effect.Effect<never> =>
  Effect.flatMap(EndOwner, (end) => abandon(end?.(reason) ?? Effect.void));

export { foreignStarts, registrationsOn } from "./internal/ledgerRecovery.ts";
export { canBeHeld, isHeld, isShared, Starting } from "./internal/facts.ts";
/** The Ledger position of a job's last step that ended, well or with a typed error: 0 when none did. */
export const settled = (ledger: RemoteLedger["Service"], start: Pick<Starting, "journal">) =>
  Effect.map(settlements(ledger, start), (answers) => answers.at(-1) ?? 0);
type Starting = facts.Starting;
/**
 * Lets the open that restores this process go on, for a host that waits before the program's own code begins, as for a paused job's next input.
 * Once that code begins the open goes on by itself, so a provider's call or a tool never needs this.
 */
export const parked = Effect.flatMap(Guard, (guard) => guard?.parked ?? Effect.void);

/**
 * Inside a step: end these children of the step's own process, last first, as `Process.terminateChild` does, but as the host's own work and
 * no tool, so a guard that refuses the step's sender does not stop it. A name that is no child of this process changes nothing.
 */
export const endChildren = Effect.fnUntraced(function* (names: ReadonlyArray<Name>) {
  const caller = selfIn(yield* Effect.context<never>());
  if (!caller) return yield* Effect.die(new Error("a process call was used outside a step"));
  const service = yield* Process;
  for (const name of names.toReversed())
    yield* service
      .terminateChild(name, { id: "end:" + caller.delivery + ":" + name, caller })
      .pipe(Effect.catchTag("NotChild", () => Effect.void));
});

/** Read the build of the process making a Ledger write. Only the host binds it. */
export const writerBuild = Effect.map(Writer, (build) => build);

export type { InstallationGuard } from "./internal/ledgerRegistration.ts";
interface Recovery<P extends readonly Any[]> {
  readonly installation?: Installation;
  readonly guard?: InstallationGuard;
  readonly programs: P;
  readonly place: Place;
  readonly versions?: ReadonlyMap<Any, string>;
  /** The owner of every start this registry makes itself. With it, starts of this place that have no parent stay untouched. */
  readonly root?: Id;
  /** Keep these registrations and their healthy children after the restart budget runs out. */
  readonly holdOnExhaustion?: (name: Name) => boolean;
  readonly sendFrom?: (
    issuer: Id,
    name: Name,
    key: string,
    message: unknown,
    metadata: Schema.Json,
    replay: boolean,
    source?: Name,
  ) => Effect.Effect<void, SendError>;
}

/** Reattach this place's processes on the Ledger in the caller's context. */
export const recover = <const P extends readonly Any[]>(options: Recovery<P>) =>
  Effect.flatMap(RemoteLedger, (ledger) => recoverOn(ledger, options));

/** A host can keep its private Ledger out of the services inherited by every step. */
export const recoverOn = <const P extends readonly Any[]>(
  ledger: RemoteLedger["Service"],
  options: Recovery<P>,
): Effect.Effect<
  Process["Service"] & {
    readonly change: (request: Change) => Effect.Effect<boolean>;
    readonly start: <A extends P[number]>(
      child: ChildSpec<A>,
      call: CallOptions,
    ) => Effect.Effect<typeof Process.StartAnswer.Type>;
  },
  ProgramUnavailable,
  | Scope.Scope
  | Journal
  | Supervisor
  | Exclude<RequirementsOf<P[number]>, Process | Journal | Supervisor>
> =>
  Effect.gen(function* () {
    const settings = {
      recheck: yield* setting("recheck", defaults.recheck),
      answer: yield* setting("answer", defaults.answer),
    };
    const claims = registrations(ledger, journalDefaults.conflicts, options.guard?.claim);
    const { saved, installed, finishMissing, endMissing, joinChildren, approvedJob } =
      yield* recoverable(
        ledger,
        claims,
        options.place,
        options.programs,
        options.versions,
        options.root,
        options.holdOnExhaustion,
        options.installation,
        options.guard?.endedBy,
        options.guard !== undefined,
      );
    const scope = yield* Scope.fork(yield* Effect.scope);
    const { contextOf, opened } = options.installation ?? {};
    const installation: Installation | undefined = options.installation && {
      ...options.installation,
      // The registry below makes the service, and only its processes ask for this.
      ...(contextOf
        ? { contextOf: (program) => Context.add(contextOf(program), Process, service) }
        : {}),
      // Code that is read from outside its process gets no `Process` of the runtime.
      ...(opened
        ? { opened: (given) => opened((program) => Context.omit(Process)(given(program))) }
        : {}),
    };
    const registry = yield* makeRegistry(
      options.place,
      {
        started: (fact) => publishReady(ledger, fact),
        exited: (process, fact) => appendFact(ledger, process, fact),
        decided: (process, fact) => appendFact(ledger, process, fact),
      },
      readerOn(ledger, settings),
      claims,
      signalsOn(
        ledger,
        settings.recheck,
        Effect.provideService(readRegistry, RemoteLedger, ledger),
      ),
      installed,
      options.holdOnExhaustion,
      installation,
      options.guard?.forJob,
      localRestarts(ledger),
      {
        tooLarge: Schema.is(TooBig),
        // A save that lost its race too often is in doubt as well.
        failed: Schema.is(Schema.Union([Failure, RevisionConflict])),
      },
      options.installation?.waiting.size
        ? (owner, join) => Effect.orDie(joinChildren(owner, join))
        : undefined,
      (target, request, action) => Effect.orDie(endMissing(target, request, action)),
    ).pipe(Scope.provide(scope));
    const sendFrom = options.sendFrom;
    const checked =
      (replay: boolean): typeof registry.send =>
      (name, message, options) =>
        Effect.contextWith((context: Context.Context<never>) => {
          const caller = selfIn(context);
          const issuer = caller && registry.registered(caller);
          if (!sendFrom || !issuer || !caller?.source || caller !== options.caller)
            return replay
              ? Effect.die(new Error("unverified replay"))
              : Effect.fail(new NoProcess({ process: name }));
          return sendFrom(
            issuer,
            name,
            options.id,
            message,
            caller.source,
            replay,
            Name.make(caller.name),
          );
        });
    const service: Process["Service"] = sendFrom
      ? serviceOver({ ...registry, verify: checked(true) }, registry.whereis, checked(false))
      : serviceOver(registry, registry.whereis, sendOn(ledger, settings));
    yield* registry.restore(saved).pipe(
      Effect.provideService(Process, service),
      Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
    );
    if (options.guard?.consume) {
      const consume = options.guard.consume((start, operation, action, source) =>
        options.installation?.waiting.has(start.id)
          ? finishMissing(start, operation, action)
          : registry
              .finish(
                start,
                readFacts(ledger, start.process).pipe(
                  Effect.map(
                    ({ holder, life }) => holder?.id === start.id && life.stopping === operation,
                  ),
                ),
                action,
                source,
              )
              .pipe(
                Effect.catchDefect((cause) =>
                  cause instanceof ProgramUnavailable ? Effect.fail(cause) : Effect.die(cause),
                ),
              ),
      );
      yield* Effect.forkIn(consume, scope);
    }
    const runtime = Context.add(yield* Effect.context(), Process, service);
    const exhausted = options.guard?.exhausted;
    if (exhausted)
      yield* Queue.take(registry.held).pipe(
        Effect.flatMap((start) =>
          exhausted(
            start,
            registry.revive(start, approvedJob(start)).pipe(
              Effect.provideContext(runtime),
              Effect.catchDefect((cause) =>
                cause instanceof ProgramUnavailable ? Effect.fail(cause) : Effect.die(cause),
              ),
            ),
          ).pipe(
            Effect.catchDefect((cause) => ErrorReporter.report(Cause.die(cause))),
            Effect.forkIn(scope),
          ),
        ),
        Effect.forever,
        Effect.forkIn(scope),
      );
    const start = <A extends P[number]>(child: ChildSpec<A>, call: CallOptions) =>
      registry
        .start(child, {
          ...call,
          id: JSON.stringify([runnableOf(child.program).parts.name, child.version, call.id]),
        })
        .pipe(Effect.provideContext(runtime));
    return { ...service, start, change: registry.change };
  });

export { registration };
export { restartAfter, isRestart, type Restart } from "./internal/supervise.ts";
export { ExitAdmission, exitAdmission, type MayStop } from "./ProcessLedger.exitAdmission.ts";
export { SIGNALS } from "./internal/streams.ts";
export { Exit } from "./internal/signalEntry.ts";

export { Addressed, acceptsInput } from "./internal/addressed.ts";

/** The room belongs to the registration. The write checks that registration again inside its transaction. */
export const roomOf = (ledger: RemoteLedger["Service"], name: Name, id: Id) =>
  Effect.map(readFacts(ledger, name), ({ holder }) =>
    holder?.id === id ? holder.room : undefined,
  );

/** Append through the checked client only while the same registration owns the room and name. */
export const deliver = (
  ledger: Ledger["Service"],
  to: { readonly name: Name; readonly id: Id; readonly room: string },
  delivery: string,
  body: Schema.Json,
) =>
  ledger.transaction((tx) => {
    const read = registration(tx, to.name);
    if (Result.isFailure(read)) return false;
    const { holder, life } = read.success;
    if (holder?.id !== to.id || holder.room !== to.room || life.fate._tag !== "live") return false;
    const sent = tx.append(inboxOf(to.name), EntryId.make(delivery), { type: "message", body });
    if (Result.isFailure(sent)) throw sent.failure;
    return true;
  });
export {
  childOrigin,
  deliveryResult,
  finishing,
  deliveryResults,
  hostedPublications,
  observation,
  publications,
  readStepPosition,
} from "./internal/ledgerPublications.ts";
export { propagate, republish, Event } from "./internal/step.ts";

/** Verify a dynamic child against the installed binding, including all its providers, before any child starts. */
export const prepared = Effect.fnUntraced(function* (
  program: Any,
  name: string,
  declaration: Declaration,
  args: unknown,
) {
  const { parts } = runnableOf(program);
  if (parts.name !== name || parts.declaration !== declaration) return false;
  if (!parts.prepare) return parts.committed !== undefined;
  const needs = declaration.needs.map(({ service }) => service);
  return Result.isSuccess(
    yield* parts.prepare({ hasArgs: parts.args !== undefined, args }).pipe(
      Effect.result,
      // The check runs the child's own code too. It sees the caller's providers of the child's needs, and nothing else of the caller.
      Effect.updateContext(Context.pick(...needs) as (around: Context.Context<never>) => never),
    ),
  );
});
