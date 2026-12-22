/**
 * The runner's core: one wake, under the object's one lock. It reads every hosted row, serves each process that has work (a new inbox entry, a
 * due timer, or a wake cut before), writes what the next wake needs, and sets the one alarm. Nothing a later wake reads is kept in memory.
 *
 * **Details**
 *
 * A wake first sets the alarm `retry` ahead, so a wake cut anywhere is found again. Each live row asks the Ledger once, `wait(place,
 * inbox/<name>, cursor)`: `Ready` is work, `Parked` is none and a wake to come. A process with work opens its journal with its own open id,
 * which appends nothing, boots a life on it, runs the step a cut wake left, every due timer, and up to `batch` inbox entries, each one step
 * whose journal record carries the entry's revision. Then the alarm is the earliest of every process's earliest timer, now plus `recheck`, now
 * when a process had more than `batch` entries waiting, and now plus `retry` after a Ledger failure; with no hosted process, there is none.
 *
 * Each step's end goes to the process's output stream, `outputs/<name>`, as it ends (`outputs.ts`), and a life catches up at boot the ends
 * of steps a cut or failed wake kept on the journal but never wrote there.
 *
 * A step that finishes the process keeps its output first, then leaves a row that owes only the normal exit.
 * A life can also be taken over (another place opened its journal), which writes one `taken_over` fact and leaves the row; a defect, `BadRow` from the Ledger
 * among them, and an output append the Ledger refuses, writes one `exited` fact and leaves the row; any other Ledger failure is reported and
 * kept, and a later wake tries again.
 */
import { type BadRow, Failure, type RemoteLedger, Revision } from "@kalfa/ledger";
import type { ParkedWaits, Reader } from "@kalfa/ledger/cloudflare";
import {
  Cause,
  Clock,
  Context,
  Duration,
  Effect,
  ErrorReporter,
  Exit,
  Match,
  Option,
  Result,
  Schema,
  Semaphore,
  Stream,
} from "effect";
import { SecureRandom } from "effect/crypto";

import { type InvalidProgram, invalid } from "../../internal/declaration.ts";
import { isTakenOver } from "../../internal/exit.ts";
import {
  type Decision,
  type Exited,
  fateOf,
  type Started,
  type TakenOverFact,
} from "../../internal/facts.ts";
import { openLedgerJournal } from "../../internal/ledger.ts";
import {
  appendFact,
  inboxOf,
  processesOf,
  readFacts,
  startOnce,
  unavailable as unavailableOf,
} from "../../internal/ledgerFacts.ts";
import { deliveryOf } from "../../internal/ledgerInbox.ts";
import { hasArgs, type Parts } from "../../internal/parts.ts";
import { bootLife, mintPid } from "../../internal/process.ts";
import { notStarted } from "../../internal/registry.ts";
import {
  classOf,
  type Name,
  type Place,
  type HostedAnswer as StartAnswer,
  type StartAnswer as RegisteredAnswer,
} from "../../internal/schemas.ts";
import { Recipient, Writer } from "../../internal/self.ts";
import { ProgramUnavailable } from "../../JournalLedger.ts";
import { Process } from "../../Process.ts";
import type { DeliveryId } from "../../Step.ts";
import { awaitingRelease, shutdown, stopsOf } from "./children.ts";
import {
  type Alarm,
  type Ending,
  type Finished,
  type Kv,
  type Live,
  type Row,
  rowsOn,
  type Starting,
} from "./hosted.ts";
import { outputsOn, readTag } from "./outputs.ts";
import { processOn, liveProcess } from "./process.ts";
import { registeredOn, type Installation, type Reference } from "./registered.ts";
import type { Settings } from "./settings.ts";
import { forLife, scan } from "./signals.ts";
import { propose } from "./supervision.ts";

/** Why a wake ran: a start, a wake from the Ledger, or the platform's alarm. */
export type Cause = "start" | "ledger" | "alarm";

/** A start as the core takes it, decoded: the process name, its program's name, and its args' JSON form. */
export interface StartCall {
  readonly process: Name;
  readonly program: string;
  readonly args?: Schema.Json | undefined;
}

/** What one runner object reaches: its place, its storage and alarm, the Ledger, its own reader, and the app's services. */
export interface Ports {
  readonly installed?: Installation;
  readonly place: Place;
  readonly kv: Kv;
  readonly alarm: Alarm;
  readonly ledger: RemoteLedger["Service"];
  readonly parked: ParkedWaits["Service"];
  readonly reader: Reader.Reader["Service"];
  /** The app's services, built once: what the programs need, and a tracer or an `ErrorReporter` when the app gives one. */
  readonly services: Context.Context<never>;
}

/** The shared runner core. Each class exposes just its own start. */
export interface Runner {
  readonly register: (
    ref: Reference,
  ) => Effect.Effect<RegisteredAnswer, BadRow | ProgramUnavailable>;
  /** Starts a process here, and answers once its init ended, or why it did not start. A temporary Ledger failure keeps the row for retry. */
  readonly start: (call: StartCall) => Effect.Effect<StartAnswer, ProgramUnavailable>;
  /** The Ledger's wake: the call goes to the reader first, with no lock, then a wake runs. It never fails. */
  readonly woken: (call: unknown) => Effect.Effect<void>;
  /** The platform's alarm: a wake. Only a failure to set the alarm itself fails it, so the platform delivers it again. */
  readonly alarm: Effect.Effect<void>;
}

/** How one life's run ended badly, by its `Cause`. */
type Fault =
  | { readonly _tag: "cut" }
  | { readonly _tag: "taken_over" }
  | { readonly _tag: "unavailable"; readonly error: ProgramUnavailable }
  | { readonly _tag: "defect"; readonly class: string };

const isUnavailable = Schema.is(ProgramUnavailable);

const isFailure = Schema.is(Failure);

/** A Ledger failure in a thrown value, or the `ProgramUnavailable` it was wrapped in, looked for along its causes. */
const unavailableIn = (thrown: unknown): ProgramUnavailable | undefined => {
  let current = thrown;

  for (let depth = 0; depth < 4 && current !== undefined; depth += 1) {
    if (isUnavailable(current)) {
      return current;
    }

    if (isFailure(current)) {
      return new ProgramUnavailable({ reason: current });
    }

    current = current instanceof Error ? current.cause : undefined;
  }

  return undefined;
};

/**
 * How a life's run ended, by its `Cause`: cut from outside, taken over, a Ledger failure that may heal, or a defect. `BadRow` never heals, so
 * it is a defect, as 2143's reader reads it.
 */
const faultOf = (cause: Cause.Cause<unknown>): Fault => {
  const reason = cause.reasons.find((one) => Cause.isDieReason(one) || Cause.isFailReason(one));

  if (reason === undefined) {
    return { _tag: "cut" };
  }

  if (isTakenOver(cause)) {
    return { _tag: "taken_over" };
  }

  const thrown = Cause.isDieReason(reason)
    ? reason.defect
    : Cause.isFailReason(reason)
      ? reason.error
      : undefined;
  const unavailable = unavailableIn(thrown);

  if (unavailable !== undefined && unavailable.reason._tag !== "BadRow") {
    return { _tag: "unavailable", error: unavailable };
  }

  return { _tag: "defect", class: classOf(unavailable ?? thrown) };
};

/** What one life's run in a wake did: how many inbox entries it took, the inbox revision its Model reached, and its earliest timer. */
type Ran =
  | { readonly _tag: "finished"; readonly taken: number }
  | {
      readonly _tag: "live";
      readonly scanned: number;
      readonly taken: number;
      readonly cursor: number;
      readonly earliest: number | undefined;
    };

/** An empty context, typed as one that holds what an erased run needs: merged onto the caller's, it says so. */
const erased: Context.Context<unknown> = Context.makeUnsafe<unknown>(new Map());

/** What a wake's work needs: the programs' erased requirements, which the wake provides. */
type Erased<A, E = never> = Effect.Effect<A, E, unknown>;

/** The counts a wake's span carries: rows read, and inbox entries handled. */
interface Counts {
  hosted: number;
  taken: number;
  dormant?: boolean;
}

/** The runner over its ports, with its programs by name and its decoded settings. */
export const makeRunner = (
  programs: ReadonlyMap<string, Parts>,
  settings: Settings,
  ports: Ports,
): Runner => {
  const lock = Semaphore.makeUnsafe(1);
  const rows = rowsOn(ports.kv);
  const { ledger, parked, place } = ports;
  const registered =
    ports.installed &&
    registeredOn(
      ledger,
      rows,
      place,
      ports.installed,
      settings.conflicts,
      Effect.fnUntraced(function* (holder, operation) {
        if (yield* shutdown(ledger, holder, operation)) return true;
        const wait = yield* unavailableOf(
          parked.wait(holder.id, stopsOf(holder.id), Revision.make(0)),
        );
        return wait._tag === "Ready" && !!(yield* shutdown(ledger, holder));
      }),
    );
  const process = processOn(ledger, settings);
  const retry = Duration.toMillis(settings.retry);
  const recheck = Duration.toMillis(settings.recheck);
  const unavailable = (reason: Failure | ProgramUnavailable["reason"]) =>
    new ProgramUnavailable({ reason });

  /** The programs' services, the runner's `Process` and the app's, set under every wake. A step's requirements are erased here. */
  const provided = <A, E>(effect: Effect.Effect<A, E, unknown>): Effect.Effect<A, E> =>
    effect.pipe(
      Effect.updateContext((caller: Context.Context<never>) =>
        Context.merge(erased, Context.add(Context.merge(caller, ports.services), Process, process)),
      ),
    );

  const partsFor = (program: string): Effect.Effect<Parts> => {
    const parts = programs.get(program);

    return parts === undefined
      ? Effect.die(new Error(`the runner has no program named ${program}`))
      : Effect.succeed(parts);
  };

  /** Args on the wire or a stored row, checked before decoding can discard unknown fields. */
  const argsOf = (parts: Parts, from: Pick<StartCall, "args">): Erased<unknown, InvalidProgram> => {
    if (parts.checkArgs === undefined) {
      return parts.args === undefined
        ? Effect.void
        : Schema.decodeUnknownEffect(Schema.toCodecJson(parts.args))(from.args).pipe(Effect.orDie);
    }
    if (parts.args === undefined) {
      return Effect.fromResult(parts.checkArgs(from.args, Object.hasOwn(from, "args") ? 1 : 0));
    }
    return Schema.decodeUnknownEffect(Schema.toCodecJson(parts.args), {
      onExcessProperty: "error",
    })(from.args).pipe(Effect.mapError(() => invalid("args", "args")));
  };

  /**
   * One life of a row's process in this wake: it opens the journal with the row's open id, boots, runs the step a cut wake left and every due
   * timer, then takes up to `budget` inbox entries past the Model's cursor and the row's floor, each one step, firing the due timers after each.
   * Each step's end is appended to the output stream before the next step runs, and then the row is put with the Model's cursor, so the row's
   * cursor marks how far the stream holds every end. At boot, the steps the journal kept past it, whose ends a cut or failed wake did not
   * write, get one `shown` of the Model (`catchUp`).
   */
  const lifeOnce = (
    row: Live,
    budget: number,
    died: (id: DeliveryId, cause: Cause.Cause<unknown>) => void,
    progress: (live: Live) => void,
    stop?: number,
    previous?: Decision,
  ) =>
    Effect.flatMap(partsFor(row.program), (parts) =>
      Effect.scoped(
        Effect.gen(function* () {
          let floor = Math.max(row.floor, row.cursor);
          const args = yield* argsOf(parts, row);
          const opened = yield* openLedgerJournal(
            ledger,
            row.journal,
            row.open,
            settings.conflicts,
            unavailable,
          );
          const life = yield* bootLife(parts, { args, hasArgs: hasArgs(parts) }, opened, {
            self: { name: row.process, pid: row.pid },
            ready: Effect.void,
            died,
            ...(row.registration && parts.output ? { refusal: readTag } : {}),
            ...(row.recover && previous && parts.output
              ? { replay: { id: previous.delivery, tag: readTag } }
              : {}),
          });
          const outputs = outputsOn(ledger, row.process, parts, row.registration?.id, row.pid);
          const recovered = yield* life.recovered;
          /** The row, put with what the life reached once every end so far is on the stream. */
          const written = Effect.suspend(() => {
            const { recover: _, pending: _pending, ...rest } = row;
            const next = {
              ...rest,
              cursor: Math.max(life.cursor(), floor),
              earliest: Option.getOrNull(life.earliest()),
              ...(row.registration ? { waiting: life.waiting() } : {}),
            };
            progress(next);
            return rows.put(next);
          });

          // A program with no outputs has no stream to write to.
          const ended = parts.output ? life.refused() : undefined;
          const answered = new Set(recovered.map((end) => end.answers));
          if (row.pending) {
            const delivery = previous?.delivery;
            const entry = row.pending;
            if (
              !row.recover ||
              !delivery ||
              (entry._tag === "shown"
                ? entry.answers.length !== 1 || entry.answers[0] !== delivery
                : entry.answers !== delivery)
            )
              return yield* Effect.die(
                new Error("saved output does not answer the interrupted step"),
              );
            yield* outputs.resume(entry, delivery);
            answered.add(delivery);
          } else if (
            row.recover &&
            previous &&
            life.replayed?.id === previous.delivery &&
            recovered.length === 0
          ) {
            // The journal can confirm a replay before the first pending KV write.
            // Its state still shows that step's value, or the tag of its typed refusal.
            const { id, refusal = ended } = life.replayed;
            if (refusal !== undefined)
              yield* outputs.resume({ _tag: "refused", answers: id, error: refusal }, id);
            else {
              const value = yield* life.present;
              if (Option.isSome(value))
                yield* outputs.write([{ _tag: "shown", answers: id, value: value.value }]);
            }
            answered.add(id);
          }
          yield* outputs.write(
            recovered,
            row.recover && previous ? (pending) => rows.put({ ...row, pending }) : undefined,
          );
          // A cut after confirmation leaves no recovered step. A timer or local answer also
          // leaves no inbox entry for catchUp. Retry its end under the original delivery id.
          const final = life.finished();
          if (final !== undefined && !answered.has(final)) {
            const shown = yield* life.present;
            if (ended !== undefined)
              yield* outputs.resume({ _tag: "refused", answers: final, error: ended }, final);
            else if (Option.isSome(shown))
              yield* outputs.write([{ _tag: "shown", answers: final, value: shown.value }]);
            answered.add(final);
          }
          yield* outputs.catchUp(Math.max(row.cursor, floor), life, answered);
          let taken = 0;
          const drain = Effect.gen(function* () {
            yield* Stream.runForEach(life.pending, outputs.write);
            // Leave the previous live hints until cleanup is durable. Otherwise the next wake could park.
            if (life.finished() !== undefined) return true;
            yield* written;
            return false;
          });
          if ((yield* drain) || (stop !== undefined && life.cursor() >= stop))
            return { _tag: "finished", taken } satisfies Ran;

          // A foreign entry spends one scan slot without starting a step.
          let scanned = 0;
          while (scanned < budget) {
            const after = Revision.make(Math.max(life.cursor(), floor));
            const entries = yield* Stream.runCollect(
              ledger.read(inboxOf(row.process), after).pipe(Stream.take(budget - scanned)),
            );

            if (entries.length === 0) {
              break;
            }

            for (const entry of entries) {
              scanned += 1;
              if (!forLife(entry, row.registration?.id, row.pid)) {
                floor = entry.revision;
                continue;
              }
              yield* outputs.write(yield* life.handle(deliveryOf(entry, { inbox: true })));
              taken += 1;
              if ((yield* drain) || (stop !== undefined && life.cursor() >= stop))
                return { _tag: "finished", taken } satisfies Ran;
            }
          }

          return {
            _tag: "live",
            scanned,
            taken,
            cursor: Math.max(floor, life.cursor()),
            earliest: Option.getOrUndefined(life.earliest()),
          } satisfies Ran;
        }),
      ).pipe(
        Effect.provideService(
          Process,
          ports.installed
            ? liveProcess(ledger, settings, parked, ports.installed, row, parts)
            : process,
        ),
        Effect.withSpan("program.run", { attributes: { "kalfa.program.name": parts.name } }),
      ),
    );

  /** The alarm points a row asks for as it stands: its earliest timer, if any. */
  const pointsOf = (row: Live): ReadonlyArray<number> =>
    row.earliest === null ? [] : [row.earliest];

  /** An unreadable reply may follow a saved start. Look only for this pid, never claim the name again. */
  const keepLast = Effect.fnUntraced(function* (
    row: Live | Ending | Finished,
    fact: Exited | TakenOverFact,
  ) {
    if ("check" in row && row.check) {
      const found = yield* unavailableOf(
        ledger.read(processesOf(row.process), Revision.make(0), { types: ["started"] }).pipe(
          Stream.filter((entry) => entry.id === `started:${row.pid}`),
          Stream.runHead,
        ),
      );
      if (Option.isNone(found)) return;
    }
    yield* appendFact(ledger, row.process, fact);
  });

  /** A temporary failure keeps the row for retry. A permanent one ends it, even if the last fact could not be kept. */
  const ended = (
    row: Live | Ending | Finished,
    fault:
      | Fault
      | { readonly _tag: "normal" }
      | { readonly _tag: "signal"; readonly reason: Exited["reason"] },
  ): Erased<ReadonlyArray<number>> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;

      const endWith = (fact: Exited | TakenOverFact) =>
        Effect.gen(function* () {
          if (registered && row.registration) {
            const cleanup: Finished = { ...row, _tag: "finished", end: fact };
            yield* rows.put(cleanup);
            return yield* registered.complete(cleanup).pipe(
              Effect.as([]),
              Effect.catchCause((cause) =>
                faultOf(cause)._tag === "cut"
                  ? Effect.interrupt
                  : faultOf(cause)._tag === "unavailable"
                    ? Effect.as(ErrorReporter.report(cause), [now + retry])
                    : Effect.orDie(Effect.failCause(cause)),
              ),
            );
          }
          const kept = yield* Effect.exit(keepLast(row, fact));

          if (Exit.isFailure(kept)) {
            const failure = faultOf(kept.cause);
            if (failure._tag === "cut") return yield* Effect.interrupt;
            if (failure._tag === "unavailable") {
              yield* ErrorReporter.report(kept.cause);
              return [now + retry];
            }
            if ("check" in row) yield* ErrorReporter.report(kept.cause);
          }

          yield* rows.delete(row.process);
          return [];
        });

      switch (fault._tag) {
        case "signal":
          return yield* endWith({ _tag: "exited", pid: row.pid, reason: fault.reason });
        case "normal":
          return yield* endWith({ _tag: "exited", pid: row.pid, reason: fault });
        case "cut":
          return yield* Effect.interrupt;
        case "taken_over":
          return yield* endWith({ _tag: "taken_over", pid: row.pid });
        case "unavailable":
          yield* ErrorReporter.report(Cause.fail(fault.error));

          return [
            now + retry,
            ...(row._tag === "live" && row.earliest !== null && row.earliest > now
              ? [row.earliest]
              : []),
          ];
        case "defect":
          return yield* endWith({
            _tag: "exited",
            pid: row.pid,
            reason: { _tag: "defect", class: fault.class },
          });
      }
    }).pipe(Effect.orDie);

  /**
   * One live row: it asks the Ledger once whether its inbox has work, and with work or a due timer runs one life and writes what it reached. A
   * wake cut inside a step left that step's entry past the row's cursor, so the next wake finds it as work. It asks again until the Ledger says `Parked`; when it says `Ready` with the batch used up, work is
   * left, and it asks for a wake now.
   */
  const serveLive = (
    start: Live,
    counts: Counts,
    previous?: Decision,
  ): Erased<ReadonlyArray<number>> => {
    let failed: { id: DeliveryId; cause: Cause.Cause<unknown> } | undefined;
    let row = start;
    return Effect.gen(function* () {
      let budget = settings.batch;
      const work = yield* scan(ledger, parked, row, (yield* partsFor(row.program)).input);
      const end = (reason: Exited["reason"]) => ended(row, { _tag: "signal", reason });
      if (work.end) {
        const parts = yield* partsFor(row.program);
        if (parts.output) {
          const opened = yield* openLedgerJournal(
            ledger,
            row.journal,
            row.open,
            settings.conflicts,
            unavailable,
          );
          const outputs = outputsOn(ledger, row.process, parts, row.registration?.id, row.pid);
          yield* outputs.finish(opened, row.pending, yield* argsOf(parts, row));
        }
        return yield* end(work.end);
      }
      if (work.stop !== undefined && row.cursor >= work.stop)
        return yield* end({ _tag: "shutdown" });
      let idleRetry = row.waiting ?? row.registration !== undefined;

      for (;;) {
        const waited = yield* parked.wait(
          row.registration?.id ?? place,
          inboxOf(row.process),
          Revision.make(Math.max(row.cursor, row.floor)),
        );
        const now = yield* Clock.currentTimeMillis;
        const due = row.earliest !== null && row.earliest <= now;

        if (waited._tag === "Parked" && !due && !row.recover && !idleRetry) {
          return work.ready ? [now] : pointsOf(row);
        }

        if (budget === 0) {
          return [now];
        }

        idleRetry = false;
        const ran = yield* lifeOnce(
          row,
          budget,
          (id, cause) => {
            failed = { id, cause };
          },
          (next) => {
            row = next;
          },
          work.stop,
          previous,
        );

        counts.taken += ran.taken;
        if (ran._tag === "finished") {
          if (work.stop !== undefined) return yield* end({ _tag: "shutdown" });
          const finished: Finished = { ...row, _tag: "finished" };
          yield* rows.put(finished);
          return yield* ended(finished, { _tag: "normal" });
        }
        budget -= ran.scanned;
        row = { ...row, cursor: Math.max(ran.cursor, row.floor), earliest: ran.earliest ?? null };
        yield* rows.put(row);

        // A `Ready` that brought nothing is no reason to ask again in this wake: the recheck asks.
        if (ran.scanned === 0 && waited._tag === "Ready") {
          return work.ready ? [now] : pointsOf(row);
        }
      }
    }).pipe(
      Effect.catchCause((cause) => {
        if (cause.reasons.some((r) => Cause.isDieReason(r) && r.defect === awaitingRelease))
          return Effect.map(Clock.currentTimeMillis, (now) => [
            now + retry,
            ...pointsOf(row).filter((at) => at > now),
          ]);
        const fault = faultOf(cause);
        if (!registered || !row.registration?.restart || fault._tag !== "defect")
          return ended(row, fault);
        const step = failed;
        const original = step && faultOf(step.cause);
        if (
          !step ||
          !original ||
          original._tag !== "defect" ||
          step.cause.reasons.some(
            (r) => Cause.isDieReason(r) && unavailableIn(r.defect) !== undefined,
          )
        )
          return Effect.orDie(Effect.failCause(cause));
        return Effect.gen(function* () {
          const staged = yield* propose(row, previous, step.id, original.class);
          yield* rows.put(staged);
          const result = yield* registered.inspect(
            staged,
            (yield* partsFor(row.program)).name,
            true,
          );
          if (result && "held" in result) return [];
          if (result && "deadline" in result) return [result.deadline];
          counts.dormant = true;
          return [];
        }).pipe(Effect.orDie);
      }),
    );
  };

  /** The pid's `started` fact, from its row. */
  const startedOf = (row: Row): Started => ({
    _tag: "started",
    pid: row.pid,
    process: row.process,
    program: row.program,
    place,
    journal: row.journal,
  });

  /** The last inbox revision placed before `position`: mail of an earlier start of the name, which this start never reads. */
  const floorOf = (name: Name, position: number) =>
    unavailableOf(
      ledger.read(inboxOf(name), Revision.make(0)).pipe(
        Stream.takeWhile((entry) => entry.position < position),
        Stream.runLast,
        Effect.map((last) =>
          Option.match(last, { onNone: () => 0, onSome: (entry) => entry.revision }),
        ),
      ),
    );

  const boot = (row: Starting) =>
    Effect.exit(
      Effect.flatMap(partsFor(row.program), (parts) =>
        Effect.scoped(
          Effect.gen(function* () {
            const args = yield* argsOf(parts, row);
            const opened = yield* openLedgerJournal(
              ledger,
              row.journal,
              row.open,
              settings.conflicts,
              unavailable,
            );
            const life = yield* bootLife(parts, { args, hasArgs: hasArgs(parts) }, opened, {
              self: { name: row.process, pid: row.pid },
              ready: Effect.void,
            });

            return Option.getOrNull(life.earliest());
          }),
        ).pipe(
          Effect.withSpan("program.run", { attributes: { "kalfa.program.name": parts.name } }),
        ),
      ),
    );

  /**
   * Finishes a start: boots the life on the row's journal, which runs the init once, then keeps the `started` fact once and puts the live row
   * with its floor. A failed init leaves the row and answers `not_started`; a name another pid took leaves the row and answers what it holds;
   * a temporary Ledger failure keeps it `starting`. BadRow during the claim or floor read stops the start for good.
   */
  const finish = (row: Starting, attempt: "fresh" | "recovered") =>
    Effect.gen(function* () {
      const booted = yield* boot(row);

      if (Exit.isFailure(booted)) {
        const fault = faultOf(booted.cause);

        if (fault._tag === "cut") {
          return yield* Effect.interrupt;
        }

        if (fault._tag === "unavailable") {
          return yield* Effect.fail(fault.error);
        }

        yield* rows.delete(row.process);

        return {
          answer: { _tag: "not_started", reason: notStarted(booted) },
          failed: booted.cause,
        } as const;
      }

      // Save cleanup before doing it. A cut or a lost exit reply can then repeat only cleanup.
      const stop = Effect.fnUntraced(function* (
        error: ProgramUnavailable,
        claim: "none" | "check" | "kept",
      ) {
        const ending: Ending | undefined =
          claim === "none" ? undefined : { ...row, _tag: "ending", check: claim === "check" };
        yield* ending === undefined ? rows.delete(row.process) : rows.put(ending);
        return {
          answer: { _tag: "not_started", reason: { _tag: "defect", class: classOf(error) } },
          failed: Cause.fail(error),
          next: ending,
        } as const;
      });

      const claimed = yield* startOnce(ledger, startedOf(row), settings.conflicts).pipe(
        Effect.catchReason("ProgramUnavailable", "BadRow", (_, error) =>
          stop(error, attempt === "fresh" ? "none" : "check"),
        ),
      );
      if ("answer" in claimed) return claimed;
      if ("error" in claimed) return yield* stop(claimed.error, "check");

      if ("fate" in claimed) {
        yield* rows.delete(row.process);

        return {
          answer:
            claimed.fate._tag === "live"
              ? ({ _tag: "already_started", pid: claimed.fate.pid } as const)
              : ({ _tag: "already_present" } as const),
        };
      }

      const floor = yield* floorOf(row.process, claimed.position).pipe(
        Effect.catchReason("ProgramUnavailable", "BadRow", (_, error) => stop(error, "kept")),
      );
      if (typeof floor !== "number") return floor;
      const live: Live = {
        ...row,
        _tag: "live",
        floor,
        cursor: floor,
        earliest: booted.value,
      };

      yield* rows.put(live);

      return { answer: { _tag: "started", pid: row.pid } as const, next: live };
    });

  const endStart = (row: Ending) => ended(row, { _tag: "defect", class: "ProgramUnavailable" });

  /** Every direct start has a row pass in the same wake. A recovered start is already in that pass. */
  const serve = (row: Row, counts: Counts): Erased<ReadonlyArray<number>> =>
    Match.valueTags(row, {
      live: (live) => serveLive(live, counts),
      ending: endStart,
      finished: (finished) => ended(finished, { _tag: "normal" }),
      starting: (starting) =>
        finish(starting, "recovered").pipe(
          Effect.flatMap((done) => {
            // A later wake has no caller to hear the failure.
            return Effect.andThen(
              done.failed === undefined ? Effect.void : ErrorReporter.report(done.failed),
              done.next === undefined ? Effect.succeed([]) : serve(done.next, counts),
            );
          }),
          Effect.catchCause((cause) =>
            Effect.flatMap(Clock.currentTimeMillis, (now) =>
              faultOf(cause)._tag === "cut"
                ? Effect.interrupt
                : Effect.as(ErrorReporter.report(cause), [now + retry]),
            ),
          ),
        ),
    });

  /** A registered object can only resume its saved holder. Pending and cleanup rows survive
   * lost replies, including the gap between publishing a new pid and writing the live row. */
  const resume = Effect.fnUntraced(function* (saved: Row, counts: Counts) {
    if (!registered) return saved.registration ? [] : yield* serve(saved, counts);
    const checked = yield* registered.inspect(saved, (yield* partsFor(saved.program)).name);
    if (!checked) {
      counts.dormant = true;
      return [];
    }
    if ("held" in checked) return [];
    if ("deadline" in checked) return [checked.deadline];
    const { row, ref } = checked;
    if (row._tag === "live")
      return yield* serveLive(row, counts, "previous" in checked ? checked.previous : undefined);
    if (row._tag === "ending") return yield* Effect.die(new Error("unexpected registered ending"));
    const booted = row.previous ? Exit.succeed(null) : yield* boot(row);
    if (Exit.isFailure(booted)) {
      const fault = faultOf(booted.cause);
      if (fault._tag === "cut") return yield* Effect.interrupt;
      if (fault._tag === "unavailable") return yield* fault.error;

      const failed = notStarted(booted);
      const cleanup: Finished = { ...row, _tag: "finished", failed };
      yield* rows.put(cleanup);
      yield* registered.complete(cleanup);
      return [];
    }
    const first = yield* registered.publish(row, ref);
    if (first === undefined) return [];
    const floor = yield* floorOf(row.process, first);
    const { previous, ...common } = row;
    const live: Live = {
      ...common,
      _tag: "live",
      floor,
      cursor: Math.max(floor, previous?.cursor ?? 0),
      earliest: booted.value,
      ...(previous ? { recover: true } : {}),
    };
    yield* rows.put(live);
    return yield* serveLive(live, counts, previous?.decision);
  });

  /**
   * One wake of `cause`, under the lock: the guard alarm first, then `first` (a start's own work), then every row, then the one alarm. A
   * failure of the rows' work is reported, never thrown; `first`'s answer is the wake's.
   */
  const wake = <A, E>(cause: Cause, first: Effect.Effect<A, E, unknown>): Effect.Effect<A, E> =>
    lock.withPermits(1)(
      provided(
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;

          // A wake can lose access to KV before it learns the deadline from any row.
          const armed = registered ? Option.getOrUndefined(yield* ports.alarm.get) : undefined;
          const guard =
            armed !== undefined && armed > now ? Math.min(armed, now + retry) : now + retry;
          yield* ports.alarm.set(guard);

          const done = yield* Effect.exit(first);

          const counts: Counts = { hosted: 0, taken: 0 };
          const points: Array<number> = [];
          const worked: Exit.Exit<void, E | ProgramUnavailable | BadRow> =
            registered && Exit.isFailure(done)
              ? Exit.failCause(done.cause)
              : yield* Effect.exit(
                  Effect.gen(function* () {
                    const all = yield* rows.all;

                    counts.hosted = all.length;

                    for (const row of all) {
                      points.push(
                        ...(yield* resume(row, counts).pipe(
                          Effect.provideService(Recipient, row.registration?.id),
                          Effect.provideService(
                            Writer,
                            row.registration?.version
                              ? {
                                  registration: row.program,
                                  version: row.registration.version,
                                }
                              : undefined,
                          ),
                        )),
                      );
                    }
                  }),
                );

          if (Exit.isFailure(worked)) {
            if (faultOf(worked.cause)._tag === "cut") {
              return yield* Effect.interrupt;
            }

            yield* ErrorReporter.report(worked.cause);
            if (registered && faultOf(worked.cause)._tag !== "unavailable") counts.dormant = true;
            else points.push(now + retry);
          }

          const left = yield* Effect.exit(rows.all);
          const after = yield* Clock.currentTimeMillis;
          if (Exit.isFailure(left)) {
            if (Cause.hasInterruptsOnly(left.cause)) return yield* Effect.interrupt;
            yield* ErrorReporter.report(left.cause);
            if (!counts.dormant && faultOf(left.cause)._tag === "unavailable")
              yield* ports.alarm.set(Math.min(guard, after + recheck, ...points));
            else yield* ports.alarm.clear;
          } else if (!left.value.length || counts.dormant) {
            yield* ports.alarm.clear;
          } else {
            if (registered && Exit.isFailure(worked)) {
              for (const row of left.value) {
                if (row._tag !== "live") continue;
                const decision = row.crash?.decision;
                if (decision?._tag === "restart" && decision.due > after) points.push(decision.due);
                if (!row.crash && row.earliest !== null && row.earliest > after)
                  points.push(row.earliest);
              }
            }
            yield* ports.alarm.set(Math.min(after + recheck, ...points));
          }
          yield* Effect.annotateCurrentSpan({
            "kalfa.program.cloudflare.hosted": counts.hosted,
            "kalfa.program.cloudflare.taken": counts.taken,
          });

          return yield* done;
        }).pipe(
          Effect.withSpan("program.cloudflare.wake", {
            attributes: { "kalfa.program.cloudflare.cause": cause, "kalfa.program.place": place },
          }),
        ),
      ),
    );

  /** A start: a row or a live name answers at once; else a `starting` row is put and finished. */
  const startOne = (call: StartCall) =>
    Effect.gen(function* () {
      const parts = yield* partsFor(call.program);

      if (parts.checkArgs !== undefined) {
        const decoded = yield* Effect.result(argsOf(parts, call));
        if (Result.isFailure(decoded)) {
          return { _tag: "not_started", reason: notStarted(Exit.fail(decoded.failure)) } as const;
        }
      } else if (parts.args === undefined) {
        if (call.args !== undefined) {
          return yield* Effect.die(
            new Error(`program ${parts.name} takes no args, and the start gave some`),
          );
        }
      } else {
        yield* Schema.decodeUnknownEffect(Schema.toCodecJson(parts.args))(call.args).pipe(
          Effect.mapError(
            () =>
              new Error(
                `the args of the start of ${call.process} do not fit program ${parts.name}`,
              ),
          ),
          Effect.orDie,
        );
      }

      const held = yield* rows.of(call.process);

      if (Option.isSome(held)) {
        return held.value._tag === "live"
          ? ({ _tag: "already_started", pid: held.value.pid } as const)
          : ({ _tag: "already_present" } as const);
      }

      const fate = fateOf((yield* readFacts(ledger, call.process)).facts);

      if (fate._tag === "live") {
        return { _tag: "already_started", pid: fate.pid } as const;
      }

      if (fate._tag !== "gone") {
        return { _tag: "already_present" } as const;
      }

      const id = SecureRandom.uuidV4Unsafe();
      const row: Row = {
        _tag: "starting",
        process: call.process,
        program: parts.name,
        ...(call.args === undefined ? {} : { args: call.args }),
        pid: yield* mintPid,
        journal: `${call.process}#${id}`,
        open: SecureRandom.uuidV4Unsafe(),
      };

      yield* rows.put(row);

      return (yield* finish(row, "fresh")).answer;
    });

  return {
    register: (ref) => {
      if (!registered) return Effect.die(new Error("unregistered runner"));
      return wake("start", registered.accept(ref)).pipe(
        Effect.flatMap((answer) =>
          answer
            ? Effect.succeed(answer)
            : readFacts(ledger, ref.process).pipe(
                Effect.map((read) => read.answers.get(ref.request)),
                Effect.flatMap((value) =>
                  value ? Effect.succeed(value) : Effect.die(new Error("start reply pending")),
                ),
              ),
        ),
      );
    },
    start: (call) => wake("start", startOne(call)),
    woken: (call) =>
      Effect.andThen(ports.reader.woken(call), wake("ledger", Effect.void)).pipe(
        Effect.catchCause((cause) =>
          faultOf(cause)._tag === "cut" ? Effect.interrupt : provided(ErrorReporter.report(cause)),
        ),
      ),
    alarm: wake("alarm", Effect.void),
  };
};
