import type { ProjectId } from "@kalfa/identity";
import { STREAM } from "@kalfa/identity/ledger";
import type { RoomDoor, TreeRefused } from "@kalfa/kernel";
import {
  BadRow,
  child,
  EntryId,
  EntryName,
  type Ledger,
  type Placed,
  type Refusal,
  type Revision,
  RevisionConflict,
  StorageFailed,
  type Transaction,
  Unreachable,
} from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import {
  Cause,
  Clock,
  Deferred,
  Duration,
  Effect,
  Equal,
  ErrorReporter,
  FiberMap,
  Option,
  Result,
  Schedule,
  Schema,
} from "effect";

import { signalId, writer } from "./ControlAdmission.ts";
import { endings, pending } from "./Ending.ts";
import { indexChild } from "./Job.ts";
import { ownerOf, Unowned } from "./JobOwner.ts";
import type { Summons } from "./MentionAccess.ts";
import { pauses, registration, roomName, waiting } from "./Pause.ts";
import { access } from "./Read.ts";
import { scriptStart } from "./Script.ts";
import { Origin } from "./ScriptDecision.ts";
import { endsWait } from "./ScriptRunner.ts";
import type { Launch } from "./ScriptRunner.ts";
import {
  authenticate,
  canonical,
  delivered,
  evidence,
  isWakeUp,
  failure,
  keyOf,
  refusals,
  type SendFailed,
  stamp,
} from "./Send.ts";
import { refuses } from "./SendResult.ts";
import { AgentClaim } from "./Start.ts";
import type { SendDoor } from "./Tree.ts";
import { rows, strict } from "./TreeLedger.ts";
import { projectOf } from "./Writers.ts";

type Id = typeof Process.Id.Type;
type Guard = ReturnType<ProcessLedger.InstallationGuard["forJob"]>;
type Job = Guard["owner"];
const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);
/** The longest wait between two runs of a step whose result cannot be saved. */
const longest = Duration.hours(1);
const handoffs = "os/handoffs";
const isRunner = Schema.is(Schema.Struct({ writer: Schema.TaggedStruct("runner", {}) }));
const isApp = Schema.is(Schema.TaggedStruct("app", {}));
const isEntryId = Schema.is(EntryId);
const isMetadata = Schema.is(Program.Metadata);
const lives = "os/lives";
const address = Schema.decodeUnknownSync(ProcessLedger.Addressed, strict);

/**
 * Whom the end of another process, or a stop, is handled for: whoever asked for the saved operation behind it. Only the runner's own rows
 * count, and a row that names nobody stands for nobody.
 */
const askerOf = (tx: Transaction, metadata: Program.Metadata): Program.Metadata | undefined => {
  const { operation } = metadata;
  if (!isRunner(metadata) || !isEntryId(operation)) return;
  const row = Option.getOrUndefined(tx.get(ProcessLedger.SIGNALS, operation));
  if (!row || !isRunner(row.metadata)) return;
  const { initiator, identity, signal } = row.metadata;
  if (isMetadata(initiator)) return initiator;
  // A person's own command writes a stop itself, under that person's stamp.
  return isApp(signal) && identity !== undefined
    ? { identity, writer: { _tag: "runner" } }
    : undefined;
};

// An unreadable entry must keep its place. Never advance the cursor on a failed proof.
const checked = <A, E>(read: Effect.Effect<A, E>) =>
  read.pipe(
    Effect.catchDefect((cause) => Effect.fail(cause)),
    Effect.tapError(() => ProcessLedger.parked),
    Effect.retry(Schedule.spaced(recheck)),
    Effect.orDie,
  );

/** What failed in a cause, with the Ledger's own reason in place of a wrapper around it. */
const reasons = (cause: Cause.Cause<unknown>) =>
  cause.reasons.flatMap((reason) => {
    const error = Cause.isFailReason(reason)
      ? reason.error
      : Cause.isDieReason(reason)
        ? reason.defect
        : undefined;
    return error instanceof Object && "reason" in error ? [error, error.reason] : [error];
  });
const outage = (cause: Cause.Cause<unknown>) =>
  reasons(cause).some((error) => Schema.is(Unreachable)(error) || Schema.is(StorageFailed)(error));

export const wake = (ledger: Pick<Ledger["Service"], "wait">, after: Revision) =>
  Effect.andThen(
    ProcessLedger.parked,
    ledger.wait(pauses, after).pipe(Effect.timeoutOption(recheck), checked, Effect.asVoid),
  );

type Wait = Revision | { wake: Effect.Effect<void> };

/** Keep only the provider, never its decision. A later send can supply a missing
 * standalone door, also when that send itself is refused. */
export function standaloneDoors() {
  const doors = new Map<string, SendDoor["Service"]>();
  let changed = Deferred.makeUnsafe<void>();
  const bind = (senders: Parameters<typeof authenticate>[3], door: SendDoor["Service"]) => {
    doors.set(canonical(senders), door);
    const previous = changed;
    changed = Deferred.makeUnsafe<void>();
    Deferred.doneUnsafe(previous, Effect.void);
  };
  return {
    bind,
    find: (senders: Parameters<typeof authenticate>[3]) => doors.get(canonical(senders)),
    wait: () => ({ wake: Effect.andThen(ProcessLedger.parked, Deferred.await(changed)) }),
  };
}

/**
 * What a process may do when only the project stands behind it. `waits`: it could, but a reviewed row it needs is gone. The row may come back
 * at a later open, so its work is kept, as a paused job's is.
 */
export type Standing = "may" | "waits" | "no";
/** What the project's start file and its reviewed rows let a process do with nobody behind it. Only startup can answer. */
export interface Starts {
  /** The launch of this process, when the installed program that it runs is a script. None for any other, whatever its arguments are. */
  readonly script: (tx: Transaction, job: Job) => typeof Launch.Type | undefined;
  /** Whether it may act as the project: a line of the start file started it, or a script that may act so has it as its own step. */
  readonly acts: (tx: Transaction, job: Job) => Standing;
  /** Whether it may start this child: only a script that may act as the project starts anything, and only its own steps. */
  readonly begins: (tx: Transaction, job: Job, child: ProcessLedger.Starting) => Standing;
  /** The project's stamp on the start of a process that a line of the start file started. None for any other process. */
  readonly line: (tx: Transaction, job: Job) => Program.Metadata | undefined;
}

/**
 * The wait happens after the transaction. Only the retry decides whether the job can proceed. `starts` says what a process with nobody
 * behind it may do: the saved start line is what lets it work.
 */
export function guardFor(
  ledger: Ledger["Service"],
  computer: { project: ProjectId; place: typeof Process.Place.Type },
  root: Id,
  installed?: SendDoor["Service"],
  doors = standaloneDoors(),
  operations: ReadonlyMap<string, "stop" | "kill"> = new Map(),
  starts?: Starts,
  summon?: Summons,
) {
  const scope = { project: computer.project, computer: computer.place };
  const byProject = (metadata: Program.Metadata) =>
    Option.exists(projectOf(metadata), ({ project }) => project === computer.project);
  /** Work that only the project stands behind. A host that cannot read the start file leaves it for one that can. */
  const byLine = (tx: Transaction, ask: (starts: Starts) => Standing) => {
    const standing = starts ? ask(starts) : "waits";
    return standing === "waits"
      ? { wake: wake(ledger, tx.head(pauses).revision) }
      : standing === "may";
  };
  /** Whether the start file started the outermost job this process works for. Saved starts that cannot say mean no. */
  function ofStartFile(tx: Transaction, job: Job) {
    try {
      return ownerOf(tx, { ...scope, root }, job).person === null;
    } catch (cause) {
      if (cause instanceof Unowned) return false;
      throw cause;
    }
  }
  /**
   * Whether the sender may use the job's room, or `at`, another one, for the job. Work in the job's own room is the job
   * going on, so it takes the right to start there, unless the project's start file started the outermost job. Another
   * room the job calls into takes `use`.
   */
  function allowed(tx: Transaction, job: Job, metadata: Program.Metadata, at?: string) {
    const { holder } = registration(tx, job);
    if (!holder?.room || holder.id !== job.id) return false;
    // Nobody sends a signal. The operation behind it names whom its step acts for.
    if ("signal" in metadata) return false;
    // The stamp alone proves no start line.
    if (byProject(metadata)) {
      // A start line puts its process in one room, and nothing saved lets it use another.
      if (at !== undefined && at !== holder.room) return false;
      return byLine(tx, ({ acts }) => acts(tx, job));
    }
    const senders = Option.getOrUndefined(stamp(metadata.identity))?.senders;
    if (!senders) return false;
    // Earlier standalone mail carries the runner stamp and sender chain but no
    // delegation flag. Check that chain with the installed door on this draft.
    const standalone = tx.head(STREAM).revision === 0;
    const door = standalone ? (doors.find(senders) ?? installed) : undefined;
    if (standalone) {
      if (!Equal.equals(metadata.writer, { _tag: "runner" })) return false;
      if (metadata.delegated !== undefined && metadata.delegated !== true) return false;
      if (!door) return doors.wait();
    }
    // A standalone host has no project's rooms, and its door says only who may use one.
    const current: Result.Result<
      RoomDoor["Service"] & {
        readonly run?: (room: string) => Result.Result<void, TreeRefused>;
      },
      TreeRefused | SendFailed
    > =
      standalone && door
        ? authenticate(tx, door, computer, senders)
        : Result.map(access(tx, computer.project, senders), ({ gate }) => gate);
    if (Result.isFailure(current)) {
      if (current.failure.reason === "unavailable") throw current.failure;
      if (standalone) return doors.wait();
      return false;
    }
    const room = at ?? holder.room;
    const permission = current.success.check(room, "use");
    if (Result.isFailure(permission)) {
      if (permission.failure.reason === "unavailable") throw permission.failure;
      return false;
    }
    const { run } = current.success;
    if (room !== holder.room || !run || Result.isSuccess(run(room))) return true;
    // A room's own flow only ever works to start something.
    const flow = holder.role === "flow" && job.name === roomName(room);
    return !flow && ofStartFile(tx, job);
  }
  const forJob: ProcessLedger.InstallationGuard["forJob"] = (job, parked, program) => {
    // Whether an installed script runner runs here: the program itself, as the host runs it. A name in a record or a message says nothing.
    const scripted = !!program && scriptStart(program) !== undefined;
    const wait = (after: Wait) => (typeof after === "number" ? wake(ledger, after) : after.wake);
    // An init has no Step. Its authority comes from the exact saved start, even on a different opener.
    function initial(owner: Job, before = Infinity): Effect.Effect<Program.Metadata | undefined> {
      return ledger
        .transaction((tx) => {
          const row = Option.getOrThrow(
            tx.get(ProcessLedger.streamOf(owner.name), EntryId.make("starting:" + owner.id)),
          );
          const { original } = registration(tx, owner);
          if (
            !original ||
            row.position >= before ||
            row.type !== "starting" ||
            !Equal.equals(row.body, original) ||
            !Equal.equals(row.metadata.writer, { _tag: "runner" })
          )
            throw new Error("invalid initial authority");
          const source = row.metadata.initiator;
          if (source !== undefined)
            return { resolve: Effect.succeed(Schema.decodeUnknownSync(Program.Metadata)(source)) };
          const { parent, request } = original;
          if (parent?.id && (parent.process !== "root" || parent.id !== root)) {
            const name = Process.Name.make(parent.process);
            const { id } = parent;
            return {
              resolve: ProcessLedger.childOrigin(tx, name, id, request).pipe(
                Effect.flatMap((value) =>
                  value === "init" ? initial({ name, id }, row.position) : Effect.succeed(value),
                ),
              ),
            };
          }
          return {
            resolve: Effect.succeed(
              tx.head(STREAM).revision === 0 ? { ...row.metadata, delegated: true } : row.metadata,
            ),
          };
        })
        .pipe(
          Effect.flatMap(({ resolve }) => resolve),
          checked,
        );
    }
    const timer: Guard["timer"] = (origin) =>
      origin.pipe(
        Effect.flatMap((source) => (source === "init" ? initial(job) : Effect.succeed(source))),
        Effect.flatMap((source) =>
          source && (byProject(source) || Option.isSome(stamp(source.identity)))
            ? Effect.succeed(source)
            : Effect.fail(failure("unavailable", new Error("missing timer authority"))),
        ),
        checked,
      );
    const loop = Effect.fnUntraced(function* <A = never>(
      attempt: (tx: Transaction) => boolean | Wait,
      receive?: (after: Wait) => Effect.Effect<A | undefined>,
    ) {
      for (;;) {
        const result = yield* ledger.transaction(attempt).pipe(checked);
        if (typeof result === "boolean") return result;
        if (!receive) yield* wait(result);
        else {
          const reply = yield* receive(result);
          if (reply !== undefined) return reply;
        }
      }
    });
    const receiveInput = Effect.fnUntraced(function* (
      message: Parameters<Guard["input"]>[0],
      outstanding: Parameters<Guard["input"]>[1],
      reply = false,
    ) {
      const { id, inbox, metadata, due } = message;
      const stream = InboxLedger.streamOf(job.name);
      const receive =
        outstanding &&
        Effect.fnUntraced(function* (after: Wait) {
          // Only a matching answer may overtake held work. The same draft pins the inbox wake.
          const page = yield* ledger
            .transaction((tx) => {
              for (const mail of Result.getOrThrow(rows(tx, stream))) {
                if (mail.revision <= outstanding.after || mail.type !== "addressed") continue;
                const route = address(mail.body);
                if (
                  route.to.id !== job.id ||
                  route.to.name !== job.name ||
                  !outstanding.matches(route.message)
                )
                  continue;
                return {
                  route,
                  reply: {
                    id: Program.DeliveryId.make(mail.id),
                    metadata: mail.metadata,
                    message: route.message,
                  },
                };
              }
              return { revision: tx.head(stream).revision };
            })
            .pipe(checked);
          if (page.reply) {
            yield* delivered(ledger, page.route, page.reply, page.reply.message, computer).pipe(
              checked,
            );
            return page.reply;
          }
          yield* Effect.raceFirst(wait(after), ledger.wait(stream, page.revision).pipe(checked));
        });
      const check = (attempt: (tx: Transaction) => boolean | Wait) => loop(attempt, receive);
      // The stop of a job whose end is decided has no inbox row. It names its saved exit, and no pause holds it back.
      if (inbox === undefined && "signal" in metadata) {
        const asker = yield* ledger.transaction((tx) => askerOf(tx, metadata)).pipe(checked);
        return !!asker && (yield* loop((tx) => allowed(tx, job, asker))) && { metadata: asker };
      }
      // Only a timer has no inbox row, and it carries no authority. For a sender who lost access the host still ends a wait
      // when the program it runs here is an installed script runner and that runner's saved wait is over: only on this wait's own timer.
      if (inbox === undefined && !reply) {
        const over = scripted && !!due && endsWait(due, yield* Clock.currentTimeMillis);
        return yield* check(
          (tx) => waiting(tx, job, scope, root) ?? (over || allowed(tx, job, metadata)),
        );
      }
      const key = EntryId.make(id);
      const mail = yield* ledger
        .transaction((tx) => Option.getOrThrow(tx.get(stream, key)))
        .pipe(checked);
      if ("signal" in mail.metadata) {
        const asker = yield* ledger.transaction((tx) => askerOf(tx, mail.metadata)).pipe(checked);
        if (!asker) return false;
        const answer = yield* check(
          (tx) => waiting(tx, job, scope, root) ?? allowed(tx, job, asker),
        );
        return answer === true ? { metadata: asker } : answer;
      }
      if (mail.type !== "addressed")
        return yield* check((tx) => {
          if (tx.head(STREAM).revision === 0 && metadata.delegated !== true) return false;
          return waiting(tx, job, scope, root) ?? allowed(tx, job, metadata);
        });
      const route = address(mail.body);
      yield* delivered(ledger, route, message, message.message, computer).pipe(checked);
      return yield* check((tx) => {
        const { send, to } = route;
        const receipt = keyOf(send);
        const record = evidence(tx, Option.getOrThrow(tx.get("os/sends", receipt)));
        const { decision } = record.saved;
        const current = Option.getOrThrow(tx.get(stream, key));
        if (
          to.id !== job.id ||
          to.name !== job.name ||
          decision._tag !== "accepted" ||
          decision.revision !== (inbox ?? mail.revision) ||
          !Equal.equals(current, mail) ||
          !Equal.equals(current.metadata, metadata) ||
          !Equal.equals(current.metadata.writer, { _tag: "runner" })
        )
          throw new Error("invalid input receipt");
        const refused = Option.getOrUndefined(tx.get(refusals, receipt));
        const fact = { send, to, entry: key, revision: mail.revision };
        if (refused) {
          if (
            refused.type !== "refused" ||
            !refuses(refused.body, fact) ||
            !Equal.equals(refused.metadata.writer, { _tag: "runner" })
          )
            throw new Error("invalid refusal");
          return false;
        }
        const after = waiting(tx, job, scope, root);
        if (!reply && typeof after === "number") return after;
        if (after === false) return false;
        const permit = allowed(tx, job, metadata);
        if (permit === true)
          Result.getOrThrow(
            tx.append("os/takes", receipt, {
              type: "taken",
              body: fact,
            }),
          );
        if (permit !== false) return permit;
        // A crash can leave the take without its run. It stays the only record, so the sender hears "interrupted". Nobody hears of a wake-up,
        // and only a refusal lets the job's host send the next one. A script saved nothing of an answer yet, and only a refusal opens its question.
        const { origin } = current.metadata;
        const answers = Schema.is(Origin)(origin) && origin.by === "answer";
        if (Option.isSome(tx.get("os/takes", receipt)) && !isWakeUp(record) && !answers)
          return false;
        Result.getOrThrow(
          tx.append(refusals, receipt, { type: "refused", body: { ...fact, reason: "denied" } }),
        );
        return false;
      });
    });
    // Said once for each wait, so a disk that stays full is heard. The next input ends the wait.
    let told = false;
    const input: Guard["input"] = (message, outstanding) =>
      Effect.tap(receiveInput(message, outstanding), () =>
        Effect.sync(() => {
          told = false;
        }),
      );
    const reply: Guard["reply"] = (message) =>
      receiveInput(message, undefined, true).pipe(Effect.map((value) => value === true));
    const handoff: Guard["handoff"] = (work, metadata) =>
      loop((tx) => {
        const key = child(EntryName.make(job.id), EntryId.make(work.key));
        const prior = Option.getOrUndefined(tx.get(handoffs, key));
        const { id, tool, params, use, token } = work;
        const original =
          metadata ??
          Option.getOrThrow(tx.get(InboxLedger.streamOf(job.name), EntryId.make(id))).metadata;
        const body = {
          job: { ...job },
          ...scope,
          source: original,
          id,
          tool,
          params,
          use,
          key: work.key,
          ...(token ? { token } : {}),
        };
        if (prior) {
          if (
            prior.type !== "admitted" ||
            !Equal.equals(prior.body, body) ||
            !Equal.equals(prior.metadata.writer, { _tag: "runner" })
          )
            throw new Error("handoff changed during replay");
          return true;
        }
        const after = waiting(tx, job, scope, root);
        if (after !== undefined) return after;

        const permit = allowed(tx, job, original);
        if (permit !== true) return permit;
        Result.getOrThrow(tx.append(handoffs, key, { type: "admitted", body }));
        return true;
      });
    const retry: Guard["retry"] = (metadata) =>
      loop((tx) => waiting(tx, job, scope, root) ?? allowed(tx, job, metadata));
    const unreadable = (cause: unknown) => {
      const text = `job ${job.id} waits: its record on ${ProcessLedger.streamOf(job.name)} cannot be read`;
      return ErrorReporter.report(Cause.die(new Error(text, { cause })));
    };
    const storageOut = (cause: Cause.Cause<unknown>) =>
      Effect.suspend(() => {
        if (told) return Effect.void;
        told = true;
        const text = `job ${job.id} waits for storage to write ${ProcessLedger.streamOf(job.name)}`;
        return ErrorReporter.report(Cause.die(new Error(text, { cause: Cause.squash(cause) })));
      });
    // The one point where a life is admitted. A final decision marks the job on its own draft,
    // so either it finds this life already saved, or this life finds the mark and never runs.
    const begin: Guard["begin"] = (pid, patient) => {
      const admit = ledger.transaction((tx) => {
        const { holder, life } = registration(tx, job);
        if (holder?.id !== job.id || life.stopping) return false;
        // Out of restarts, only the one pid that a saved approval names may live.
        const { approval } = life;
        if (approval ? approval.next !== pid : ProcessLedger.isHeld(life)) return false;
        const body = { job: { ...job }, pid };
        Result.getOrThrow(tx.append(lives, EntryId.make(pid), { type: "admitted", body }));
        return true;
      });
      if (!patient) return Effect.orDie(admit);
      return admit.pipe(
        // An outage passes by itself. Anything else holds the job back, so say it.
        Effect.tapCause((cause) =>
          outage(cause) ? storageOut(cause) : unreadable(Cause.squash(cause)),
        ),
        Effect.catchDefect((cause) => Effect.fail(cause)),
        Effect.retry(Schedule.spaced(recheck)),
        Effect.orDie,
      );
    };
    const unsaved: Guard["unsaved"] = Effect.fnUntraced(function* (cause, patient, repeats = 0) {
      const ended = yield* ledger
        .transaction((tx) => {
          const { holder, life } = registration(tx, job);
          return holder?.id === job.id && life.stopping !== undefined;
        })
        .pipe(
          Effect.orElseSucceed(() => false),
          Effect.catchDefect(() => Effect.succeed(false)),
        );
      if (ended) return "ended";
      const bad = reasons(cause).some(Schema.is(BadRow));
      if (!patient || !(bad || outage(cause))) return "failed";
      yield* bad ? unreadable(Cause.squash(cause)) : storageOut(cause);
      yield* Effect.sleep(Duration.min(Duration.times(recheck, 2 ** repeats), longest));
      return "again";
    });
    return { owner: job, begin, unsaved, timer, input, reply, handoff, retry, parked };
  };
  const claim: ProcessLedger.InstallationGuard["claim"] = (
    job,
    stream,
    key,
    entry,
    expected,
    metadata,
  ) =>
    Effect.flatMap(AgentClaim, (claimed) =>
      ledger
        .transaction<
          Result.Result<Placed | "denied" | { _tag: "waiting"; wake: Effect.Effect<void> }, Refusal>
        >((tx) => {
          const actual = tx.head(stream).revision;
          if (actual !== expected) return Result.fail(new RevisionConflict({ expected, actual }));
          const after = waiting(tx, job, scope, root);
          if (after === false) return Result.succeed("denied");
          if (after !== undefined)
            return Result.succeed({ _tag: "waiting", wake: wake(ledger, after) });
          const child = Schema.decodeUnknownSync(ProcessLedger.Starting, strict)(entry.body);
          const permit =
            metadata &&
            (byProject(metadata)
              ? !!starts && byLine(tx, ({ begins }) => begins(tx, job, child))
              : allowed(tx, job, metadata));
          if (!permit) return Result.succeed("denied");
          if (permit !== true) return Result.succeed({ _tag: "waiting", wake: permit.wake });
          const start = { ...entry, metadata: { ...entry.metadata, initiator: metadata } };
          const placed =
            summon && claimed === stream
              ? summon(tx, stream, key, start)
              : tx.append(stream, key, start);
          if (Result.isSuccess(placed)) indexChild(tx, child, placed.success.position);
          return placed;
        })
        .pipe(Effect.flatMap(Effect.fromResult)),
    );
  /** Whether the job may go on: false once it is over, and while it is held what to wait for. */
  const held = (tx: Transaction, job: Job) => waiting(tx, job, scope, root);
  const consume: NonNullable<ProcessLedger.InstallationGuard["consume"]> = (finish) =>
    Effect.gen(function* () {
      const running = yield* FiberMap.make<string, void, never>();
      const recover = (error: { readonly _tag: string }, reason = error) =>
        reason._tag === "Unreachable" ||
        reason._tag === "StorageFailed" ||
        reason._tag === "RevisionConflict"
          ? Effect.sleep(recheck)
          : Effect.die(error);
      // One defect must not end the work for every other job. Report it, then the next read tries again.
      const retry = (defect: unknown) =>
        Effect.andThen(ErrorReporter.report(Cause.die(defect)), Effect.sleep(recheck));
      const chosen = (tx: Transaction, job: Job) => {
        const { original, effective } = registration(tx, job);
        return effective(original!);
      };
      const item = (tx: Transaction, { choice }: ReturnType<typeof pending>[number]) => ({
        start: chosen(tx, choice.target),
        operation: keyOf({ issuer: choice.claim.issuer, local: choice.claim.request.local }),
        action: choice.claim.request.action,
        exit: signalId(choice.claim),
      });
      // One transaction reads them all. A row that cannot be read spoils that whole transaction, so
      // then each ending is read alone, and only the ones that fail are left out and reported.
      const readEndings = ledger
        .transaction((tx) => ({
          work: pending(tx).map((ending) => item(tx, ending)),
          revision: tx.head(endings).revision,
        }))
        .pipe(
          Effect.catchCause((cause) =>
            Effect.gen(function* () {
              if (outage(cause)) return yield* Effect.failCause(cause);
              const { all, revision } = yield* ledger.transaction((tx) => ({
                all: Result.getOrThrow(rows(tx, endings)),
                revision: tx.head(endings).revision,
              }));
              let named = false;
              const work = yield* Effect.forEach(all, (row) =>
                ledger
                  .transaction((tx) => pending(tx, [row]).map((ending) => item(tx, ending)))
                  .pipe(
                    Effect.catchCause((cause) => {
                      if (outage(cause)) return Effect.failCause(cause);
                      named = true;
                      const text = `the ending of job ${row.id} on ${endings}, or a record it names, cannot be read`;
                      const error = new Error(text, { cause: Cause.squash(cause) });
                      return Effect.as(ErrorReporter.report(Cause.die(error)), []);
                    }),
                  ),
              );
              if (!named) yield* ErrorReporter.report(cause);
              return { work: work.flat(), revision };
            }),
          ),
        );
      return yield* Effect.gen(function* () {
        const { work, revision } = yield* readEndings;
        for (const { start, operation, action, exit } of work) {
          yield* FiberMap.run(
            running,
            operation,
            finish(start, operation, action, {
              signal: { stream: ProcessLedger.SIGNALS, id: exit },
              writer,
              operation: exit,
            }).pipe(
              Effect.catch((error) => recover(error, error.reason)),
              Effect.catchDefect(retry),
            ),
            { onlyIfMissing: true },
          );
        }
        yield* ledger.wait(endings, revision).pipe(Effect.timeoutOption(recheck));
      }).pipe(
        Effect.catch((error) => recover(error)),
        Effect.catchDefect(retry),
        Effect.forever,
      );
    }).pipe(Effect.scoped);
  return {
    forJob,
    claim,
    consume,
    held,
    allowed,
    endedBy: (operation: string, start: ProcessLedger.Starting) =>
      operations.get(operation + ":" + start.id),
  };
}
