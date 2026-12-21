import {
  BadRow,
  EntryId,
  RemoteLedger,
  Revision,
  RevisionConflict,
  Unreachable,
} from "@kalfa/ledger";
import { Clock, Effect, Equal, Exit, Option, Redacted, Result, Schema, Stream } from "effect";
import { SecureRandom } from "effect/crypto";

import {
  RegisteredFact,
  Started,
  successor,
  validDecision,
  type Decision,
  type Policy,
  type Starting,
  type Answered,
} from "../../internal/facts.ts";
import { unfinished } from "../../internal/journal.ts";
import { openLedgerJournal } from "../../internal/ledger.ts";
import {
  appendFact,
  factsIn,
  processesOf,
  readFacts,
  unavailable,
} from "../../internal/ledgerFacts.ts";
import { registrations } from "../../internal/ledgerRegistration.ts";
import { snapshot } from "../../internal/parts.ts";
import { mintPid } from "../../internal/process.ts";
import { notStarted } from "../../internal/registry.ts";
import { Id, Name, type Place, StartAnswer } from "../../internal/schemas.ts";
import { withoutStep } from "../../internal/step.ts";
import { ProgramUnavailable } from "../../JournalLedger.ts";
import type { ChildSpec } from "../../Process.ts";
import type { Live, Row, rowsOn, Starting as Pending, Finished } from "./hosted.ts";
import { defaults } from "./settings.ts";
import { report, installedProgram, type Hosted } from "./supervision.ts";

export const Reference = Schema.TaggedStruct("registered", {
  process: Name,
  id: Id,
  request: Schema.NonEmptyString,
});
export type Reference = typeof Reference.Type;

export interface Project {
  readonly place: Place;
  readonly runners: {
    readonly getByName: (id: string) => {
      readonly start: (call: typeof Reference.Encoded) => PromiseLike<unknown>;
    };
  };
}
type Selection<P extends Hosted> = Omit<ChildSpec<P>, "shutdown" | "role"> & {
  readonly request: string;
  readonly room: string;
  readonly version: string;
  readonly selection?: string;
};

const bad = (cause: unknown) => new BadRow({ cause: Redacted.make(cause) });
const mismatch = () => bad(new Error("the saved registration and this runner disagree"));
const failure = (cause: unknown) => (Schema.is(ProgramUnavailable)(cause) ? cause : bad(cause));

/**
 * Save the selection on the project's Ledger before reaching the object. A retry of a pending
 * request can propose a different UUID. Resume only the saved claim with the same selection.
 *
 * @category constructors
 */
export const startHosted = Effect.fnUntraced(function* <P extends Hosted>(
  project: Project,
  spec: Selection<P>,
): Effect.fn.Return<StartAnswer, ProgramUnavailable | BadRow | Unreachable, RemoteLedger> {
  const ledger = yield* RemoteLedger;
  const selected = installedProgram(spec.program);
  if (!selected) return yield* mismatch();
  const { parts, restart } = selected;
  const process = spec.name;
  const request = JSON.stringify(["app", spec.request]);
  const program = spec.selection ?? parts.name;
  if (
    ![spec.request, spec.room, spec.version, program].every(Schema.is(Schema.NonEmptyString)) ||
    !Schema.is(Name)(process)
  )
    return yield* mismatch();
  const id = Id.make(SecureRandom.uuidV4Unsafe());
  const args = yield* Effect.exit(snapshot(parts, spec).pipe(Effect.updateContext(withoutStep)));
  const proposal: Starting | Answered = Exit.isFailure(args)
    ? {
        _tag: "answered",
        id,
        process,
        request,
        answer: { _tag: "not_started", reason: notStarted(args) },
      }
    : {
        _tag: "starting",
        id,
        process,
        request,
        program,
        version: spec.version,
        room: spec.room,
        place: project.place,
        journal: process + "#" + id,
        shutdown: 5000, // Same five-second worker default as the registry.
        ...(restart ? { restart } : {}),
        ...args.value.fields,
      };
  return yield* dispatch(ledger, project.runners, proposal, defaults.conflicts, { app: true });
});

export const dispatch = Effect.fnUntraced(function* (
  ledger: RemoteLedger["Service"],
  runners: Project["runners"],
  proposal: Starting | Answered,
  conflicts: number,
  { app, retryOnPending }: { app?: boolean; retryOnPending?: boolean | undefined },
) {
  const { process, request } = proposal;
  const claim = yield* registrations(ledger, conflicts)
    .claim(process, request, Effect.succeed(proposal), retryOnPending)
    .pipe(Effect.mapError(failure));
  if (claim._tag === "waiting") return yield* mismatch();
  if (claim._tag !== "starting" && (claim._tag !== "already_present" || retryOnPending))
    return claim;
  const { answers, holder } = yield* readFacts(ledger, process);
  const answer = answers.get(request);
  if (answer) return answer;
  if (
    !holder ||
    proposal._tag !== "starting" ||
    !Equal.equals(holder, app ? { ...proposal, id: holder.id, journal: holder.journal } : proposal)
  )
    return yield* mismatch();
  const ref = Reference.make({ id: holder.id, request, process });
  const reply = yield* Effect.tryPromise({
    try: () => runners.getByName(holder.id).start(ref),
    catch: (cause) => new Unreachable({ cause: Redacted.make(cause) }),
  });
  const decoded = yield* Schema.decodeUnknownEffect(StartAnswer, { onExcessProperty: "error" })(
    reply,
  ).pipe(Effect.mapError(bad));
  if (decoded._tag !== "not_started" && (decoded._tag !== "started" || decoded.id !== holder.id))
    return yield* bad(reply);
  const confirmed = (yield* readFacts(ledger, process)).answers.get(request);
  if (!Equal.equals(confirmed, decoded)) return yield* bad(reply);
  return decoded;
});

export interface Installation {
  readonly id: Id;
  readonly runners: Project["runners"] | undefined;
  readonly selections: ReadonlyMap<object, string>;
  readonly policies: ReadonlyMap<string, Policy>;
  readonly versions: ReadonlyMap<string, string>;
}
type History = Effect.Success<ReturnType<typeof readFacts>>;
type Rows = ReturnType<typeof rowsOn>;

// An owed fact can arrive late. A final decision for that pid always wins.
const owed = (history: History, pid: string) =>
  (!history.exhausted || history.life.approval !== undefined) &&
  history.life.fate._tag === "owed" &&
  history.life.fate.last === pid &&
  history.facts.some((f) => f._tag === "exited" && f.pid === pid && f.down);
const pendingFor = (history: History, row: Pending) =>
  row.previous === undefined
    ? history.life.started === undefined && history.first === undefined
    : owed(history, row.previous.pid) &&
      (!history.holder?.restart ||
        (successor(history.life) === row.pid &&
          Equal.equals(history.life.decision, row.previous.decision)));

/** The hosted runner has one writer per id. A policy decision can still change while it boots.
 * Check that the same life is due at the exact head where we publish it. */
export const registeredOn = (
  ledger: RemoteLedger["Service"],
  rows: Rows,
  place: Place,
  installed: Installation,
  conflicts: number,
  stopRequested: (
    holder: Starting,
    operation?: string,
  ) => Effect.Effect<boolean, ProgramUnavailable>,
) => {
  const claims = registrations(ledger, conflicts);
  const check = Effect.fnUntraced(function* (ref: Reference, row?: Row, known?: History) {
    const history = known ?? (yield* readFacts(ledger, ref.process));
    const { holder } = history;
    if (
      !holder ||
      ref.id !== installed.id ||
      holder.id !== ref.id ||
      holder.request !== ref.request ||
      holder.place !== place ||
      !holder.version ||
      !holder.room ||
      !Equal.equals(holder.restart, installed.policies.get(holder.program)) ||
      installed.versions.get(holder.program) !== holder.version ||
      (row &&
        (!Equal.equals(row.registration, holder) ||
          row.process !== holder.process ||
          row.program !== holder.program ||
          row.journal !== holder.journal ||
          !Equal.equals(row.args, holder.args)))
    )
      return yield* mismatch();
    if (holder.parent) {
      const { process, pid, id } = holder.parent;
      if (!id || !Schema.is(Name)(process)) return yield* mismatch();
      const parent = yield* readFacts(ledger, process);
      // The parent need only have owned that life when it started this child.
      const then = factsIn(
        parent.entries.filter((e) => e.position < history.claimed),
        process,
        processesOf(process),
      );
      if (
        Result.isFailure(then) ||
        then.success.holder?.id !== id ||
        then.success.holder.place !== place ||
        then.success.life.fate._tag !== "live" ||
        then.success.life.fate.pid !== pid
      )
        return yield* mismatch();
    }
    return { ...history, holder };
  });
  const accept = Effect.fnUntraced(function* (ref: Reference) {
    const saved = yield* rows.all;
    const row = saved[0];
    const { holder, life, answers } = yield* check(ref, row);
    if (saved.length > 1 || life.closing) return yield* mismatch();
    const answer = answers.get(ref.request);
    if (answer) return answer;
    if (!row) {
      if (life.started) return yield* mismatch();
      const { process, program, journal, args } = holder;
      yield* rows.put({
        _tag: "starting",
        process,
        program,
        journal,
        ...(args === undefined ? {} : { args }),
        registration: holder,
        pid: yield* mintPid,
        open: SecureRandom.uuidV4Unsafe(),
      });
    }
    return undefined;
  });

  const opened = Schema.is(
    Schema.Struct({ record: Schema.TaggedStruct("opened", { id: Schema.NonEmptyString }) }),
  );
  const verifyStep = Effect.fnUntraced(function* (row: Row, decision: Decision) {
    // Opening a missing id would itself claim the journal. Require our last open first.
    const last = yield* unavailable(
      Stream.runLast(
        ledger.read("journal/" + row.journal, Revision.make(0), { types: ["opened"] }),
      ),
    );
    if (Option.isNone(last) || !opened(last.value.body) || last.value.body.record.id !== row.open)
      return yield* mismatch();
    const journal = yield* openLedgerJournal(
      ledger,
      row.journal,
      row.open,
      conflicts,
      (reason) => new ProgramUnavailable({ reason }),
    );
    if ((yield* unfinished(journal)) !== decision.delivery) return yield* mismatch();
  });

  const release = Effect.fnUntraced(function* (holder: Starting, failed?: StartAnswer) {
    yield* claims.finish(holder, failed).pipe(Effect.mapError(failure));
    yield* rows.delete(holder.process);
  });

  // A held child and a scheduled restart still belong to the same owner.
  // Neither has a live pid to signal. Cancel any restart before releasing the name.
  const stopped = Effect.fnUntraced(function* (holder: Starting, life: History["life"]) {
    if (!holder.parent || !(yield* stopRequested(holder, life.stopping))) return false;
    if (life.fate._tag === "owed")
      yield* appendFact(ledger, holder.process, { _tag: "ended", pid: life.fate.last });
    yield* release(holder);
    return true;
  });

  const publish = Effect.fnUntraced(function* (row: Pending, ref: Reference) {
    const { pid, process, program, journal } = row;
    const fact: RegisteredFact = {
      _tag: "started",
      pid,
      process,
      program,
      journal,
      place,
      id: ref.id,
      ...(row.registration?.parent ? { parent: row.registration.parent } : {}),
    };
    for (let count = 1; ; count++) {
      const history = yield* check(ref, row);
      const { life, first, head } = history;
      if (life.fate._tag === "live" && life.fate.pid === pid && first !== undefined) {
        if (
          !Equal.equals(life.started, fact) ||
          !Equal.equals(life.previous, row.previous?.decision)
        )
          return yield* mismatch();
        return first;
      }
      if (
        life.closing ||
        !pendingFor(history, row) ||
        history.answers.get(ref.request)?._tag === "not_started"
      )
        return yield* mismatch();
      if (row.previous?.decision) {
        const decision = row.previous.decision;
        if (decision._tag === "restart" && decision.due > (yield* Clock.currentTimeMillis))
          return yield* mismatch();
        yield* verifyStep(row, decision);
      }
      // Verification can span many journal reads. Check for a stop again just before publication.
      if (row.previous && (yield* stopped(history.holder, life))) return;
      const result = yield* Effect.result(
        ledger.append(
          processesOf(process),
          EntryId.make("started:" + pid),
          { type: "started", body: Schema.encodeSync(RegisteredFact)(fact) },
          { expectedRevision: head },
        ),
      );
      if (Result.isSuccess(result)) return first ?? result.success.position;
      if (Schema.is(RevisionConflict)(result.failure)) {
        if (count >= conflicts) return yield* new ProgramUnavailable({ reason: result.failure });
        continue;
      }
      const read = yield* check(ref, row);
      if (
        read.life.fate._tag === "live" &&
        Equal.equals(read.life.started, fact) &&
        read.first !== undefined
      )
        return read.first;
      return yield* unavailable(Effect.fail(result.failure));
    }
  });

  const complete = Effect.fnUntraced(function* (row: Finished) {
    const holder = row.registration;
    if (!holder) return yield* mismatch();
    if (row.failed) return yield* release(holder, { _tag: "not_started", reason: row.failed });
    const end = row.end ?? ({ _tag: "exited", pid: row.pid, reason: { _tag: "normal" } } as const);
    yield* appendFact(ledger, row.process, end);
    yield* release(holder);
  });

  // Never replace a proposal after a cut. Compare both the immutable entry and the
  // current owner before each write. A lost response is settled by the next read.
  const reconcile = Effect.fnUntraced(function* (row: Live, ref: Reference, program: string) {
    const exit = row.crash;
    if (!exit?.decision || exit.pid !== row.pid || !row.registration?.restart)
      return yield* mismatch();
    const decision = exit.decision;
    const marker: RegisteredFact = {
      _tag: decision._tag === "restart" ? "owed" : "ended",
      pid: row.pid,
    };
    let recorded = false;
    for (const fact of [exit, marker]) {
      const id = EntryId.make(fact._tag + ":" + row.pid);
      for (let attempt = 1; ; attempt++) {
        const history = yield* check(ref, row);
        const { life, head, entries } = history;
        if (life.closing || life.started?.pid !== row.pid || life.final) return history;
        const existing = entries.find((e) => e.id === id);
        if (existing) {
          if (existing.type !== fact._tag || !Equal.equals(existing.body, fact))
            return yield* mismatch();
          break;
        }
        if (fact._tag === "exited") {
          if (life.fate._tag !== "live" || !validDecision(life, decision)) return yield* mismatch();
          yield* verifyStep(row, decision);
        } else if (life.fate._tag !== "down" || !Equal.equals(life.decision, decision))
          return yield* mismatch();
        const result = yield* Effect.result(
          ledger.append(
            processesOf(row.process),
            id,
            { type: fact._tag, body: Schema.encodeSync(RegisteredFact)(fact) },
            { expectedRevision: head },
          ),
        );
        if (Result.isSuccess(result)) {
          recorded = true;
          break;
        }
        if (Schema.is(RevisionConflict)(result.failure)) {
          if (attempt >= conflicts)
            return yield* new ProgramUnavailable({ reason: result.failure });
          continue;
        }
        const read = yield* check(ref, row);
        if (
          read.entries.some(
            (e) => e.id === id && e.type === fact._tag && Equal.equals(e.body, fact),
          )
        ) {
          recorded = true;
          break;
        }
        return yield* unavailable(Effect.fail(result.failure));
      }
    }
    if (recorded) yield* report(row, program);
    return yield* check(ref, row);
  });

  const inspect = Effect.fnUntraced(function* (row: Row, program: string, staged = false) {
    const start = row.registration;
    if (!start || start.id !== installed.id) return yield* mismatch();
    const ref = Reference.make({ process: start.process, id: start.id, request: start.request });
    let history = yield* readFacts(ledger, start.process);
    if (history.holder?.id !== start.id) {
      if (history.entries.some((e) => e.id === "released:" + start.id)) {
        yield* rows.delete(row.process);
        return;
      }
      // A takeover clears ownership before release. Only finish cleanup for the
      // registration and pid that the Ledger actually recorded as taken over.
      if (
        row._tag === "finished" &&
        row.end?._tag === "taken_over" &&
        row.end.pid === row.pid &&
        row.process === start.process &&
        history.entries.some((e) => e.type === "starting" && Equal.equals(e.body, start)) &&
        history.entries.some(
          (e) =>
            e.type === "started" &&
            Schema.is(Started)(e.body) &&
            e.body.id === start.id &&
            e.body.pid === row.pid,
        ) &&
        history.entries.some((e) => e.type === "taken_over" && Equal.equals(e.body, row.end))
      ) {
        yield* release(start);
      }
      return;
    }
    if (row._tag === "live" && row.crash) history = yield* reconcile(row, ref, program);
    const { life, holder, answers } = yield* check(ref, row, history);
    if (life.closing) return;
    if (answers.get(start.request)?._tag === "not_started") {
      yield* release(holder);
      return;
    }
    const exhausted =
      life.decision?._tag === "stop" &&
      !life.final &&
      life.fate._tag === "gone" &&
      holder.restart?.exhaustion !== "end";
    if ((exhausted || life.fate._tag === "owed") && (yield* stopped(holder, life))) return;
    if (exhausted) return holder.parent ? { held: true as const } : undefined;
    if (life.fate._tag === "gone" && life.started) {
      yield* release(holder);
      return;
    }
    if (life.fate._tag === "down") return;
    if (life.stopping && life.fate._tag === "live") yield* stopRequested(holder, life.stopping);
    if (row._tag === "finished") {
      if (
        row.failed
          ? life.started !== undefined
          : life.started?.pid !== row.pid || (row.end && row.end.pid !== row.pid)
      )
        return yield* mismatch();
      yield* complete(row);
      return;
    }
    // The ready append can commit before the pending row changes to live. A
    // subsequent down and owed decision already belongs to that pending pid.
    if ((row._tag === "live" || row._tag === "starting") && owed(history, row.pid)) {
      const { decision } = life;
      if (
        holder.restart &&
        (row._tag !== "live" || !decision || !Equal.equals(row.crash?.decision, decision))
      )
        return yield* mismatch();
      if (
        decision?._tag === "restart" &&
        (staged || decision.due > (yield* Clock.currentTimeMillis))
      )
        return { deadline: decision.due };
      const cursor = row._tag === "live" ? row.cursor : (row.previous?.cursor ?? 0);
      const replacement: Pending = {
        process: row.process,
        program: row.program,
        journal: row.journal,
        open: row.open,
        registration: start,
        ...(row.args === undefined ? {} : { args: row.args }),
        _tag: "starting",
        pid: successor(life) ?? (yield* mintPid),
        previous: { pid: row.pid, cursor, ...(decision ? { decision } : {}) },
      };
      yield* rows.put(replacement);
      return { ref, row: replacement };
    }
    if (
      !(life.fate._tag === "live" && life.fate.pid === row.pid) &&
      !(row._tag === "starting" && pendingFor(history, row))
    )
      return yield* mismatch();
    if (
      row._tag === "starting" &&
      row.previous?.decision?._tag === "restart" &&
      row.previous.decision.due > (yield* Clock.currentTimeMillis)
    )
      return { deadline: row.previous.decision.due };
    return { ref, row, previous: life.previous };
  });
  return { accept, publish, inspect, complete };
};
