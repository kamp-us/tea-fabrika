import { Presence } from "@kalfa/identity";
import { ControlFailed, ControlOutcome, JobRequest } from "@kalfa/kernel";
import {
  child,
  type Entry,
  EntryName,
  EntryId,
  type Ledger,
  type Prefix,
  type Transaction,
} from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Effect, Equal, Option, Predicate, Redacted, Result, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { permits, readersOf } from "./Access.ts";
import { inspect, risksOf } from "./Consequences.ts";
import { buildOf, type Host, keyOf, writer } from "./ControlAdmission.ts";
import { commit, confirmations, controls, endings, message, validate } from "./Ending.ts";
import { Choice, jobClaim, type JobClaim, resolveJob } from "./Job.ts";
import { kept } from "./Kept.ts";
import { queueLines } from "./QueueLines.ts";
import { access, proof } from "./Read.ts";
import { rows, strict } from "./TreeLedger.ts";

const saved = Schema.decodeUnknownSync(
  Schema.Struct({
    claim: jobClaim,
    decision: Schema.Union([
      ControlOutcome.cases.ending,
      ControlOutcome.cases.refused,
      Schema.TaggedStruct("question", { id: EntryId }),
    ]),
  }),
  strict,
);
const choiceOf = Schema.decodeUnknownSync(Choice, strict);
const missing = ControlOutcome.cases.refused.make({ reason: "NoProcess" });
const denied = ControlOutcome.cases.refused.make({ reason: "denied" });
const conflict = new ControlFailed({ reason: "conflict" });
const unavailable = (cause: unknown) =>
  new ControlFailed({ reason: "unavailable", cause: Redacted.make(cause) });
const stable = ({ senders, ...claim }: JobClaim) => ({ ...claim, readers: readersOf(senders) });
const scope = ({ request, project, computer, senders }: JobClaim) => ({
  project,
  computer,
  readers: readersOf(senders),
  room: request.to.room,
  action: request.action,
  name: request.name,
});
const subject = ({ claim, ...choice }: Choice) => ({ ...choice, scope: scope(claim) });
const metadata = (claim: JobClaim) => ({
  writer,
  identity: { _tag: "stamped", senders: claim.senders },
});

const revised = (entry: EntryId) => child(EntryName.make("recheck"), entry);
function questions(tx: Transaction, claim: JobClaim) {
  const active = new Map<EntryId, Choice>();
  for (const row of Result.getOrThrow(rows(tx, controls))) {
    if (row.type !== "job") continue;
    const { claim: original, decision } = saved(row.body);
    if (
      row.id !== keyOf(original) ||
      !Equal.equals(row.metadata, { ...metadata(original), ...buildOf(row.metadata) }) ||
      !Equal.equals(row, Option.getOrThrow(tx.get(controls, row.id)))
    )
      throw new Error("invalid job receipt");
    if (!Equal.equals(scope(original), scope(claim))) continue;
    if (decision._tag === "refused") continue;
    if (decision._tag === "ending") {
      active.clear();
      continue;
    }
    const question = Option.getOrThrow(tx.get(confirmations, decision.id));
    const choice = choiceOf(question.body);
    if (
      (decision.id !== row.id && decision.id !== revised(row.id)) ||
      question.type !== "choice" ||
      question.position >= row.position ||
      !Equal.equals(question.metadata, row.metadata) ||
      !Equal.equals(choice.claim, original)
    )
      throw new Error("invalid question");
    if (original.request.choice._tag !== "ask")
      for (const [key, prior] of active)
        if (!Equal.equals(subject(prior), subject(choice))) active.delete(key);
    active.set(decision.id, choice);
  }
  return active;
}

function canShow(choice: Choice, state: State, room: string) {
  const initial = choice.visible.find((r) => r.room === room);
  if (!initial || Result.isFailure(state.gate.check(room, "read"))) return false;
  const current = proof(state, room, choice.claim.project, choice.claim.computer, choice.readers);
  return Result.isSuccess(current) && Equal.equals(current.success, initial);
}
function display(choice: Choice, state: Result.Result.Success<ReturnType<typeof access>>) {
  const {
    claim: {
      request: { name, action },
    },
    starter,
    waiting,
    owned,
  } = choice;
  const details: [string, ...string[]] = [
    action + " @" + name + " · started by " + (starter?.id ?? "the start file"),
    "Job " + choice.target.id,
    (action === "kill" ? "Kill ends the job immediately. " : "") +
      "All owned work ends. This job cannot resume.",
  ];
  const readable = (room: string | undefined) => !!room && canShow(choice, state, room);
  for (const job of owned) if (readable(job.room)) details.push("Step " + job.name);
  for (const input of waiting) {
    const job = [choice.target, ...owned].find((j) => j.id === input.job);
    if (Equal.equals(input.requester, choice.readers[0]) && readable(job?.room) && !input.taken)
      details.push("Waiting input " + input.entry);
  }
  details.push(...describe(choice.outside, readable, action, false));
  return { id: keyOf(choice.claim), details, line: action + " @" + name + " --yes" };
}

function describe(
  outside: Choice["outside"],
  readable: (room: string) => boolean,
  action: "stop" | "kill",
  isEnded: boolean,
) {
  const details: string[] = [];
  const told = new Set<string>();
  for (const risk of outside) {
    if (!readable(risk.room)) continue;
    if (risk._tag === "turn")
      details.push(
        "Turn " +
          risk.id +
          " · " +
          risk.payer +
          " · " +
          (risk.amount ?? "not reported") +
          (risk.active ? " · a later charge is possible" : ""),
      );
    else if (risk._tag === "handoff") {
      const text = "Admitted work may continue.";
      if (!details.includes(text)) details.push(text);
    } else if (risk._tag === "queue") {
      const lines = queueLines(risk, action, isEnded);
      const text = lines.join(" ");
      if (!told.has(text)) details.push(...lines);
      told.add(text);
    } else details.push(risk.change + " · " + risk.head + " · " + risk.state);
  }
  return details;
}
type Id = typeof Process.Id.Type;
export type State = Result.Result.Success<ReturnType<typeof access>>;
function outstanding(
  tx: Transaction,
  host: Host,
  choice: Choice,
  state: State,
  risks = risksOf(tx, host),
) {
  const current = risks([choice.target, ...choice.owned], choice.outside);
  const readers = readersOf(host.senders);
  const visible = (room: string) =>
    Equal.equals(readers, choice.readers)
      ? canShow(choice, state, room)
      : Result.isSuccess(state.gate.check(room, "read")) &&
        Result.isSuccess(proof(state, room, host.project, host.computer, readers));
  return describe(current, visible, choice.claim.request.action, true);
}
function projectEnding(
  tx: Transaction,
  host: Host,
  state: State,
  choice: Choice,
  decision: Ending["decision"],
  risks?: ReturnType<typeof risksOf>,
) {
  const left = outstanding(tx, host, choice, state, risks);
  return { ...decision, actor: choice.readers[0].id, ...(left.length ? { risks: left } : {}) };
}
type Ending = Pick<ReturnType<typeof validate>, "choice" | "decision">;
const finished = kept(() => [] as { readonly row: Entry; ended?: Ending }[]);

/**
 * What a reader is told of the jobs a person ended, as one transaction sees it. An ending whose jobs are all released stays as it is, so it is checked
 * once. What those jobs left running outside can still change, and so can what this reader may see, so both are read each time.
 */
export function consequences(tx: Transaction, host: Host, prefix?: Prefix) {
  const state = Result.getOrThrow(access(tx, host.project, host.senders));
  const all = finished(tx, prefix, "", [endings], (known, next) => {
    for (const row of next(endings)) known.push({ row });
  }).map((item): Ending => {
    if (item.ended) return item.ended;
    const { choice, decision } = validate(tx, item.row);
    if (decision._tag === "ended") item.ended = { choice, decision };
    return { choice, decision };
  });
  const risks = risksOf(tx, host, prefix);
  const owners = new Map<Id, Choice>();
  for (const { choice } of all)
    for (const { id } of [choice.target, ...choice.owned])
      if (!owners.has(id)) owners.set(id, choice);
  return {
    ended: (room: string) =>
      Result.isFailure(state.gate.check(room, "read"))
        ? []
        : all.flatMap(({ choice, decision }) => {
            if (choice.claim.request.to.room !== room || decision._tag !== "ended") return [];
            const receipt = projectEnding(tx, host, state, choice, decision, risks);
            return [
              {
                id: decision.entry,
                actor: receipt.actor,
                text: "Ended @" + receipt.name + ". The name is free.",
                risks: receipt.risks ?? [],
              },
            ];
          }),
    /** What a message's job left running outside, when a person ended that job. */
    risks: (id: Id) => {
      const choice = owners.get(id);
      return choice ? outstanding(tx, host, choice, state, risks) : [];
    },
  };
}

/**
 * One kind of question that a person answers. The frame below runs inside one transaction: it checks who asks, takes the facts of this
 * moment, and lets an answer through only when they equal what its person was shown. What a kind saves and sends stays in its `commit`.
 */
export interface Kind<Now extends { readonly facts: unknown }, Out> {
  /** What is true now, or the outcome when there is nothing left to decide. */
  readonly now: (state: State) => Now | Out;
  /** The facts this answer was given on. Undefined when it answers nothing yet, so the question is only shown. */
  readonly shown: (now: Now) => readonly unknown[] | undefined;
  readonly display: (now: Now, state: State) => Out;
  readonly commit: (now: Now, state: State) => Out;
}
const same = (now: unknown, shown: readonly unknown[]) =>
  shown.every((facts) => Equal.equals(facts, now));
export function settle<Now extends { readonly facts: unknown }, Out>(
  tx: Transaction,
  { project, senders }: Pick<Host, "project" | "senders">,
  kind: Kind<Now, Out>,
): Out | ControlFailed {
  const current = access(tx, project, senders);
  if (Result.isFailure(current))
    return current.failure.reason === "unavailable"
      ? unavailable(current.failure)
      : new ControlFailed({ reason: "unauthenticated" });
  const state = current.success;
  const now = kind.now(state);
  const open = (value: Now | Out): value is Now => Predicate.hasProperty(value, "facts");
  if (!open(now)) return now;
  const shown = kind.shown(now);
  return shown && same(now.facts, shown) ? kind.commit(now, state) : kind.display(now, state);
}

type Attempt = { choice: Choice; details: readonly string[] };
type Asked = { facts: unknown; choice: Choice; shown: readonly unknown[] };
const record = (tx: Transaction, claim: JobClaim) => {
  const keep = (decision: ReturnType<typeof saved>["decision"]) => {
    const body = { claim, decision };
    Result.getOrThrow(tx.append(controls, keyOf(claim), { type: "job", body }));
    return decision;
  };
  const refuse = (outcome: Extract<ControlOutcome, { _tag: "refused" }>) => {
    keep(outcome);
    return outcome;
  };
  return { keep, refuse };
};
/** Whether a job ends. What a person was shown is a saved row here, and the answer names it by its id. */
function ending(
  tx: Transaction,
  host: Host,
  root: Id,
  claim: JobClaim,
  state: State,
): ControlOutcome | ControlFailed | Asked {
  const { project, request } = claim;
  const { keep, refuse } = record(tx, claim);
  const key = keyOf(claim);
  const prior = Option.getOrUndefined(tx.get(controls, key));
  const { to, choice: input } = request;
  const active = questions(tx, claim);
  const canRead = Result.isSuccess(state.gate.check(to.room, "read"));
  const winner = Option.getOrUndefined(tx.get(endings, EntryId.make(to.id)));
  const valid = winner && validate(tx, winner);
  if (prior) {
    if (prior.type !== "job") return conflict;
    const kept = saved(prior.body);
    if (!Equal.equals(stable(kept.claim), stable(claim))) return conflict;
    if (!canRead) return denied;
    if (kept.decision._tag === "refused") return kept.decision;
    if (kept.decision._tag === "ending") {
      if (!valid || !Equal.equals(kept.decision, { ...valid.decision, _tag: "ending" }))
        throw new Error("missing ending");
      return projectEnding(tx, host, state, valid.choice, valid.decision);
    }
    const question = active.get(kept.decision.id);
    if (valid || !question) return missing;
    const read = proof(state, to.room, project, host.computer, readersOf(host.senders));
    if (Result.isFailure(read) || !Equal.equals(read.success, question.read)) return denied;
    return {
      _tag: "confirmationRequired",
      question: { ...display(question, state), id: kept.decision.id },
    };
  }
  if (!canRead) return refuse(denied);
  const asked = input._tag === "answer" ? active.get(EntryId.make(input.question)) : undefined;
  if (valid) {
    if (
      !permits(
        state.view,
        state.grants,
        readersOf(host.senders),
        to.room,
        request.action,
        (room) =>
          host.authority?.policy(room, request.action, {
            get: tx.get,
            read: tx.read,
            head: tx.head,
          }) ?? {},
      )
    )
      return refuse(denied);
    if (
      !Equal.equals(valid.choice.claim.request.to, to) ||
      request.name !== valid.choice.claim.request.name ||
      (input._tag !== "fresh" && asked?.target.id !== to.id)
    )
      return refuse(missing);
    keep({ ...valid.decision, _tag: "ending" });
    return projectEnding(tx, host, state, valid.choice, valid.decision);
  }
  const current = inspect(tx, host, root, claim);
  if (typeof current === "string") return refuse(current === "denied" ? denied : missing);
  if (input._tag === "answer" && (!asked || asked.target.id !== to.id)) return refuse(missing);
  const before = Option.getOrUndefined(tx.get(confirmations, key));
  const choice = before ? choiceOf(before.body) : current;
  if (
    before &&
    (before.type !== "choice" ||
      !Equal.equals(before.metadata, { ...metadata(choice.claim), ...buildOf(before.metadata) }))
  )
    throw new Error("invalid prepared choice");
  if (!Equal.equals(stable(claim), stable(choice.claim))) return conflict;
  if (!before) Result.getOrThrow(tx.append(confirmations, key, { type: "choice", body: choice }));
  if (!Equal.equals(subject(current), subject(choice))) {
    const id = revised(key);
    Result.getOrThrow(tx.append(confirmations, id, { type: "choice", body: current }));
    keep({ _tag: "question", id });
    return { _tag: "confirmationRequired", question: { ...display(current, state), id } };
  }
  // An unqualified yes stands only while every question its people read says the same.
  const shown = (asked ? [asked] : [...active.values()]).map(subject);
  return { facts: subject(current), choice, shown };
}
function decide(
  ledger: Ledger["Service"],
  tx: Transaction,
  host: Host,
  root: Id,
  claim: JobClaim,
  answer?: { choice: Choice; assertion: Assertion },
  preparing = false,
) {
  const { keep, refuse } = record(tx, claim);
  return settle<Asked, ControlOutcome | ControlFailed | Attempt>(tx, host, {
    now: (state) => ending(tx, host, root, claim, state),
    shown: ({ shown }) => (claim.request.choice._tag === "ask" ? undefined : shown),
    display: ({ choice }, state) => {
      keep({ _tag: "question", id: keyOf(claim) });
      return { _tag: "confirmationRequired", question: display(choice, state) };
    },
    commit: ({ choice }, state) => {
      if (preparing || (choice.policy._tag === "passkey" && !answer))
        return { choice, details: display(choice, state).details };
      if (answer && !Equal.equals(answer.choice, choice)) return refuse(denied);
      const result = commit(ledger, tx, host, root, choice, answer?.assertion);
      if (!result) return refuse(denied);
      keep(result);
      return projectEnding(tx, host, state, choice, result);
    },
  });
}
type Authority = NonNullable<Host["authority"]>;
type Assertion = Effect.Success<ReturnType<NonNullable<Authority["prove"]>>>;

export const prepareJob = Effect.fnUntraced(
  function* (ledger: Ledger["Service"], host: Host, issuer: Id, root: Id, request: JobRequest) {
    const claim = jobClaim.make({
      project: host.project,
      computer: host.computer,
      senders: host.senders,
      issuer,
      request,
    });
    const { value } = yield* ledger
      .transaction((tx) => ({ value: decide(ledger, tx, host, root, claim, undefined, true) }))
      .pipe(Effect.mapError(unavailable));
    if ("choice" in value) return;
    if (value._tag === "ControlFailed") return yield* value;
    return value;
  },
  Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
);
export const submitJob = Effect.fnUntraced(
  function* (
    ledger: Ledger["Service"],
    host: Host,
    issuer: Id,
    root: Id,
    request: JobRequest,
  ): Effect.fn.Return<ControlOutcome, ControlFailed> {
    const claim = jobClaim.make({
      project: host.project,
      computer: host.computer,
      senders: host.senders,
      issuer,
      request,
    });
    const run = (answer?: { choice: Choice; assertion: Assertion }) =>
      ledger
        .transaction((tx) => ({ value: decide(ledger, tx, host, root, claim, answer) }))
        .pipe(
          Effect.mapError(unavailable),
          Effect.map((r) => r.value),
        );
    let result = yield* run();
    if ("choice" in result) {
      const { choice, details } = result;
      const challenge = message(choice);
      const assertion =
        challenge && host.authority?.prove
          ? yield* host.authority.prove(Presence.fingerprint(challenge), details)
          : undefined;
      result = yield* run({ choice, assertion });
      if ("choice" in result) return yield* unavailable("missing proof");
    }
    if (result._tag === "ControlFailed") return yield* result;
    return result;
  },
  Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
);

export type Binding = Omit<JobRequest, "to"> & { room: string };
/** The job that a stop or kill means from now on, or nothing when no job has the name and no process can. */
export const bindJob = Effect.fnUntraced(
  function* (ledger: Ledger["Service"], host: Host, issuer: Id, root: Id, input: Binding) {
    const { room, ...request } = input;
    const key = keyOf({ issuer, request });
    const fallback = Process.Id.make(SecureRandom.uuidV4Unsafe());
    const result = yield* ledger
      .transaction((tx) => {
        const now = access(tx, host.project, host.senders);
        if (Result.isFailure(now))
          return new ControlFailed({
            reason: now.failure.reason === "unavailable" ? "unavailable" : "unauthenticated",
          });
        const existing = Option.getOrUndefined(tx.get("os/bindings", key));
        if (existing) {
          const previous = Schema.decodeUnknownSync(jobClaim, strict)(existing.body);
          if (
            previous.request.to.room !== room ||
            !Equal.equals(
              stable(previous),
              stable({
                ...previous,
                senders: host.senders,
                issuer,
                request: { ...request, to: previous.request.to },
              }),
            )
          )
            return conflict;
          return previous.request;
        }
        const job = resolveJob(tx, room, input.name, root);
        const name = job?.process ?? input.name;
        if (!Schema.is(Process.Name)(name)) return;
        const to = {
          name,
          id: job?.id ?? fallback,
          computer: host.computer,
          room,
        };
        const bound = JobRequest.make({ ...request, to });
        const claim = jobClaim.make({
          project: host.project,
          computer: host.computer,
          senders: host.senders,
          issuer,
          request: bound,
        });
        Result.getOrThrow(tx.append("os/bindings", key, { type: "binding", body: claim }));
        return bound;
      })
      .pipe(Effect.mapError(unavailable));
    if (result?._tag === "ControlFailed") return yield* result;
    return result;
  },
  Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
);
