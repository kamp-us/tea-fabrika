import { type RemoteLedger, Revision, RevisionConflict } from "@kalfa/ledger";
import { Cause, Clock, Effect, Equal, ErrorReporter, Result, Schema, Stream } from "effect";

import { ProgramUnavailable } from "../JournalLedger.ts";
import { accepts, LocalDecision, RegisteredFact, type Starting, type Started } from "./facts.ts";
import { framed } from "./ledger.ts";
import { idOf, processesOf, readFacts, unavailable } from "./ledgerFacts.ts";
import { journal } from "./ledgerPublications.ts";
import type { factsIn } from "./ledgerRegistrationFacts.ts";
import type { LocalRestarts, Remaining, Retry } from "./localRestart.ts";
import type { Defect, Pid } from "./schemas.ts";

type Ledger = RemoteLedger["Service"];
type History = Result.Result.Success<ReturnType<typeof factsIn>>;
const invalid = () => Effect.die(new Error("invalid local restart evidence"));

// Tea checks the frame sequence and answer ids. The answer must also return
// the very step that was asked, even when the handler refused the message.
const isDropped = Schema.is(Schema.TaggedStruct("dropped", {}));
export const settlements = Effect.fnUntraced(function* (
  ledger: Ledger,
  start: Pick<Starting, "journal">,
) {
  const key = "journal/" + start.journal;
  const all = yield* unavailable(Stream.runCollect(ledger.read(key, Revision.make(0))));
  if (!all.every(framed)) return yield* invalid();
  const entries = all.filter((row) => row.type !== "opened");
  const log = yield* Effect.promise(() => journal(key, all));
  const commands = new Map<number, unknown>();
  const answers: number[] = [];
  for (const { seq, record } of log.records) {
    const entry = entries[seq - 1]!;
    if (entry.type !== record._tag) return yield* invalid();
    if ("owed" in record) for (const { id, effect } of record.owed) commands.set(id, effect);
    if (!("msg" in record)) continue;
    const msg = record.msg;
    if (msg._tag !== "step_ok" && msg._tag !== "step_err") continue;
    const answer =
      record.answerTo ?? [...commands].find(([, work]) => Equal.equals(work, msg.cmd))?.[0];
    if (
      msg.cmd._tag !== "step" ||
      answer === undefined ||
      !Equal.equals(commands.get(answer), msg.cmd) ||
      (msg._tag === "step_err" && !isDropped(msg.error))
    )
      return yield* invalid();
    commands.delete(answer);
    answers.push(entry.position);
  }
  return answers;
});

const encode = Schema.encodeSync(Schema.toCodecJson(RegisteredFact));

// Use the process head observed by the same ownership check. A lost reply
// confirms this exact fact only. A read failure leaves the life parked.
const keep = Effect.fnUntraced(function* (ledger: Ledger, start: Starting, fact: RegisteredFact) {
  const { process } = start;
  const { holder, life, head, entries: before } = yield* readFacts(ledger, process);
  const id = idOf(fact);
  const row = { type: fact._tag, body: encode(fact) };
  const same = (e: (typeof before)[number]) =>
    e.id === id && e.type === row.type && Equal.equals(e.body, row.body);
  // An earlier try may have been kept although its reply was lost.
  const kept = before.find(same);
  if (kept && holder?.id === start.id && !life.stopping) return kept.position;
  if (
    holder?.id !== start.id ||
    holder.version !== start.version ||
    life.closing ||
    life.stopping ||
    !accepts(life, fact, process)
  )
    return yield* invalid();
  if (
    (fact._tag === "owed" || fact._tag === "ended") &&
    (life.fate._tag !== "down" ||
      life.fate.last !== fact.pid ||
      (life.local?._tag === "restart" ? "owed" : "ended") !== fact._tag)
  )
    return yield* invalid();
  const result = yield* Effect.result(
    ledger.append(processesOf(process), id, row, { expectedRevision: head }),
  );
  if (Result.isSuccess(result)) return result.success.position;
  const { entries } = yield* readFacts(ledger, process);
  const saved = entries.find(same);
  if (saved) return saved.position;
  if (Schema.is(RevisionConflict)(result.failure))
    return yield* new ProgramUnavailable({ reason: result.failure });
  return yield* unavailable(Effect.fail(result.failure));
});

const mark = (ledger: Ledger, start: Starting, pid: Pid, decision: LocalDecision) =>
  keep(ledger, start, { _tag: decision._tag === "restart" ? "owed" : "ended", pid });

export const remaining = Effect.fnUntraced(function* (
  ledger: Ledger,
  start: Starting,
  history: History,
) {
  const { life, retries } = history;
  // A ready fact cannot grant another life after exhaustion or cancellation.
  // A fresh claim owns a different allowance, even if it uses the same name.
  if (history.resumedAfterEnd) return yield* invalid();
  let used = 0;
  let unknown = false;
  let after = 0;
  const answers = retries.length > 0 ? yield* settlements(ledger, start) : [];
  for (const { position, decision } of retries) {
    if (!decision) unknown = true;
    else {
      const before = decision.restarts - (decision._tag === "restart" ? 1 : 0);
      if (unknown && !decision.waits) {
        if (decision._tag !== "stop" || before !== 0) return yield* invalid();
      } else if (before !== used || unknown) {
        if (before !== 0 || !answers.some((p) => p > after && p < position))
          return yield* invalid();
        unknown = false;
      }
      used = decision.restarts;
    }
    after = position;
  }
  if (answers.some((p) => p > after)) {
    used = 0;
    unknown = false;
  }
  if (unknown)
    yield* ErrorReporter.report(Cause.die(new Error("missing legacy restart allowance")));
  let pending: Remaining["pending"];
  if ((life.fate._tag === "down" || life.fate._tag === "owed") && life.local?._tag === "restart") {
    const last = life.fate.last;
    const failed = history.facts.findLast((fact) => fact._tag === "exited" && fact.pid === last);
    if (failed?._tag !== "exited" || failed.reason._tag !== "defect") return yield* invalid();
    pending = { decision: life.local, last, reason: failed.reason };
  }
  if (life.local && life.fate._tag === "down")
    yield* mark(ledger, start, life.fate.last, life.local);
  return {
    unknown,
    used,
    ...(pending ? { pending } : {}),
  } satisfies Remaining;
});

export const localRestarts = (ledger: Ledger): LocalRestarts => ({
  publish: (start: Starting, fact: Started) => keep(ledger, start, fact),
  save: Effect.fnUntraced(function* (
    start: Starting,
    pid: Pid,
    reason: Defect,
    local: LocalDecision,
  ) {
    if (!Schema.is(LocalDecision)(local)) return yield* invalid();
    yield* keep(ledger, start, { _tag: "exited", pid, reason, down: true, local });
    yield* mark(ledger, start, pid, local);
  }),
  resume: Effect.fnUntraced(function* (start: Starting, pending: Retry) {
    const delay = pending.due - (yield* Clock.currentTimeMillis);
    if (delay > 0) yield* Effect.sleep(delay);
    const { holder, life } = yield* readFacts(ledger, start.process);
    if (
      holder?.id !== start.id ||
      holder.version !== start.version ||
      life.stopping ||
      life.fate._tag !== "owed" ||
      !Equal.equals(life.local, pending)
    )
      return yield* invalid();
  }),
});
