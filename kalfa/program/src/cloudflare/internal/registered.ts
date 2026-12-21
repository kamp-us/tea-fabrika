import { BadRow, EntryId, RemoteLedger, RevisionConflict, Unreachable } from "@kalfa/ledger";
import { Effect, Equal, Exit, Redacted, Result, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Fact, Started, type Starting, type Answered } from "../../internal/facts.ts";
import { appendFact, processesOf, readFacts, unavailable } from "../../internal/ledgerFacts.ts";
import { registrations } from "../../internal/ledgerRegistration.ts";
import { partsOf, snapshot } from "../../internal/parts.ts";
import { mintPid } from "../../internal/process.ts";
import { notStarted } from "../../internal/registry.ts";
import { Id, Name, type Place, StartAnswer } from "../../internal/schemas.ts";
import { withoutStep } from "../../internal/step.ts";
import { ProgramUnavailable } from "../../JournalLedger.ts";
import type * as Program from "../../Program.ts";
import type { StartSpec } from "../RunnerObject.ts";
import type { Row, rowsOn, Starting as Pending, Finished } from "./hosted.ts";
import { defaults } from "./settings.ts";

export const Reference = Schema.TaggedStruct("registered", {
  process: Name,
  id: Id,
  request: Schema.NonEmptyString,
});
export type Reference = typeof Reference.Type;

interface Project {
  readonly place: Place;
  readonly runners: {
    readonly getByName: (id: string) => {
      readonly start: (call: typeof Reference.Encoded) => PromiseLike<unknown>;
    };
  };
}
type Selection<P extends Program.Plain> = StartSpec<P> & {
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
export const startHosted = Effect.fnUntraced(function* <P extends Program.Plain>(
  project: Project,
  spec: Selection<P>,
): Effect.fn.Return<StartAnswer, ProgramUnavailable | BadRow | Unreachable, RemoteLedger> {
  const ledger = yield* RemoteLedger;
  const parts = partsOf(spec.program);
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
        ...args.value.fields,
      };
  const claim = yield* registrations(ledger, defaults.conflicts)
    .claim(process, request, Effect.succeed(proposal))
    .pipe(Effect.mapError(failure));
  if (claim._tag === "waiting") return yield* mismatch();
  if (claim._tag !== "starting" && claim._tag !== "already_present") return claim;
  const { answers, holder } = yield* readFacts(ledger, process);
  const answer = answers.get(request);
  if (answer) return answer;
  if (
    !holder ||
    proposal._tag !== "starting" ||
    !Equal.equals(holder, { ...proposal, id: holder.id, journal: holder.journal })
  )
    return yield* mismatch();
  const ref = Reference.make({ id: holder.id, request, process });
  const reply = yield* Effect.tryPromise({
    try: () => project.runners.getByName(holder.id).start(ref),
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
  readonly versions: ReadonlyMap<string, string>;
}
type History = Effect.Success<ReturnType<typeof readFacts>>;
type Rows = ReturnType<typeof rowsOn>;

// An owed fact can arrive late. A final decision for that pid always wins.
const owed = (history: History, pid: string) =>
  !history.exhausted &&
  history.life.fate._tag === "owed" &&
  history.life.fate.last === pid &&
  history.facts.some((f) => f._tag === "exited" && f.pid === pid && f.down);
const pendingFor = (history: History, row: Pending) =>
  row.previous === undefined
    ? history.life.started === undefined && history.first === undefined
    : owed(history, row.previous.pid);

/** The hosted runner has one writer per id. A policy decision can still change while it boots.
 * Check that the same life is due at the exact head where we publish it. */
export const registeredOn = (
  ledger: RemoteLedger["Service"],
  rows: Rows,
  place: Place,
  installed: Installation,
  conflicts: number,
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
      holder.parent ||
      installed.versions.get(holder.program) !== holder.version ||
      (row &&
        (!Equal.equals(row.registration, holder) ||
          row.process !== holder.process ||
          row.program !== holder.program ||
          row.journal !== holder.journal ||
          !Equal.equals(row.args, holder.args)))
    )
      return yield* mismatch();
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

  const publish = Effect.fnUntraced(function* (row: Pending, ref: Reference) {
    const { pid, process, program, journal } = row;
    const fact: Fact = { _tag: "started", pid, process, program, journal, place, id: ref.id };
    for (let count = 1; ; count++) {
      const history = yield* check(ref, row);
      const { life, first, head } = history;
      if (life.fate._tag === "live" && life.fate.pid === pid && first !== undefined) return first;
      if (
        life.closing ||
        !pendingFor(history, row) ||
        history.answers.get(ref.request)?._tag === "not_started"
      )
        return yield* mismatch();
      const result = yield* Effect.result(
        ledger.append(
          processesOf(process),
          EntryId.make("started:" + pid),
          { type: "started", body: Schema.encodeSync(Fact)(fact) },
          { expectedRevision: head },
        ),
      );
      if (Result.isSuccess(result)) return first ?? result.success.position;
      if (Schema.is(RevisionConflict)(result.failure)) {
        if (count >= conflicts) return yield* new ProgramUnavailable({ reason: result.failure });
        continue;
      }
      const read = yield* check(ref, row);
      if (read.life.fate._tag === "live" && read.life.fate.pid === pid && read.first !== undefined)
        return read.first;
      return yield* unavailable(Effect.fail(result.failure));
    }
  });

  const release = Effect.fnUntraced(function* (holder: Starting, failed?: StartAnswer) {
    yield* claims.finish(holder, failed).pipe(Effect.mapError(failure));
    yield* rows.delete(holder.process);
  });
  const complete = Effect.fnUntraced(function* (row: Finished) {
    const holder = row.registration;
    if (!holder) return yield* mismatch();
    if (row.failed) return yield* release(holder, { _tag: "not_started", reason: row.failed });
    const end = row.end ?? ({ _tag: "exited", pid: row.pid, reason: { _tag: "normal" } } as const);
    yield* appendFact(ledger, row.process, end);
    yield* release(holder);
  });

  const inspect = Effect.fnUntraced(function* (row: Row) {
    const start = row.registration;
    if (!start || start.id !== installed.id) return yield* mismatch();
    const ref = Reference.make({ process: start.process, id: start.id, request: start.request });
    const history = yield* readFacts(ledger, start.process);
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
    const { life, holder, answers } = yield* check(ref, row, history);
    if (life.closing) return;
    if (answers.get(start.request)?._tag === "not_started") {
      yield* release(holder);
      return;
    }
    if (history.exhausted || (life.fate._tag === "gone" && life.started)) {
      yield* release(holder);
      return;
    }
    if (life.fate._tag === "down") return;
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
      const cursor = row._tag === "live" ? row.cursor : (row.previous?.cursor ?? 0);
      const replacement: Pending = {
        ...row,
        _tag: "starting",
        pid: yield* mintPid,
        previous: { pid: row.pid, cursor },
      };
      yield* rows.put(replacement);
      return { ref, row: replacement };
    }
    if (
      !(life.fate._tag === "live" && life.fate.pid === row.pid) &&
      !(row._tag === "starting" && pendingFor(history, row))
    )
      return yield* mismatch();
    return { ref, row };
  });
  return { accept, publish, inspect, complete };
};
