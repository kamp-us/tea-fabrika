import { HumanId, Presence } from "@kalfa/identity";
import { ControlOutcome } from "@kalfa/kernel";
import {
  type Ledger,
  child,
  type Entry,
  EntryId,
  EntryName,
  Position,
  Revision,
  type Transaction,
} from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Equal, Option, Result, Schema } from "effect";

import { inspect } from "./Consequences.ts";
import { buildOf, type Host, keyOf, writer } from "./ControlAdmission.ts";
import { Choice, indexChild } from "./Job.ts";
import { appendChecked } from "./JobAdmission.ts";
import { pauses } from "./Pause.ts";
import { access } from "./Read.ts";
import { rows, strict } from "./TreeLedger.ts";

export const endings = "os/endings";
export const confirmations = "os/confirmations";
export const controls = "os/controls";
const Proof = Schema.TaggedUnion({ typed: {}, passkey: { human: HumanId, reference: EntryId } });
const Winner = Schema.Struct({
  choice: Choice,
  receipt: EntryId,
  proof: Proof,
  withdraw: Schema.Array(Schema.NonEmptyString),
  signal: Schema.optionalKey(
    Schema.Struct({ entry: EntryId, pid: Process.Pid, position: Position, revision: Revision }),
  ),
});
const decode = Schema.decodeUnknownSync(Winner, strict);
const signalId = (key: EntryId) => child(EntryName.make("control"), key);
const signal = (choice: Choice, pid: typeof Process.Pid.Type) => {
  const { action, to } = choice.claim.request;
  return {
    type: "exit",
    body: {
      _tag: "exit",
      id: to.id,
      process: to.name,
      pid,
      signal: action === "kill" ? "kill" : "shutdown",
    },
    metadata: { signal: { _tag: "app" }, jobEnding: keyOf(choice.claim) },
  };
};
/** What a stop takes out of the queue. A request with no answer may still arrive, so it is owed as well. */
const withdrawal = (choice: Choice) =>
  choice.claim.request.action === "kill"
    ? []
    : choice.outside
        .filter((f) => f._tag === "queue")
        .filter(({ state, theirs }) => !theirs && (state === "queued" || state === "unknown"))
        .map(({ id }) => id);
export const message = (choice: Choice) => {
  if (choice.policy._tag === "typed") return;
  return Result.getOrThrow(
    Presence.message(choice.policy.policy, confirmations, keyOf(choice.claim), Choice, choice),
  );
};
export function commit(
  ledger: Ledger["Service"],
  tx: Transaction,
  host: Host,
  root: typeof Process.Id.Type,
  choice: Choice,
  assertion?: Presence.Assertion,
) {
  const { claim, policy } = choice;
  const receipt = keyOf(claim);
  const { to } = claim.request;
  const authorization = (
    draft: Pick<Transaction, "get" | "read" | "head">,
  ): typeof Proof.Type | undefined => {
    if (!Equal.equals(inspect(draft, host, root, claim), choice)) return;
    if (policy._tag === "typed") return { _tag: "typed" };
    const challenge = message(choice);
    if (!challenge || !assertion || policy.human !== host.senders[0].actsFor) return;
    const checked = Presence.check(
      Result.getOrThrow(access(draft, host.project, host.senders)).project,
      assertion,
      challenge,
    );
    if (Result.isFailure(checked) || checked.success.human !== policy.human) return;
    return { _tag: "passkey", human: policy.human, reference: receipt };
  };
  const proof = authorization(tx);
  if (!proof) return;
  const check = (draft: Pick<Transaction, "get" | "read" | "head">) =>
    Equal.equals(authorization(draft), proof);
  const { fate } = Result.getOrThrow(ProcessLedger.registration(tx, to.name)).life;
  const entry = signalId(receipt);
  if (Option.isSome(tx.get(ProcessLedger.SIGNALS, entry))) throw new Error("orphan exit");
  const live =
    fate._tag === "live"
      ? appendChecked(
          ledger,
          tx,
          ProcessLedger.SIGNALS,
          entry,
          signal(choice, fate.pid),
          host.identity,
          check,
        )
      : undefined;
  const body = Winner.make({
    choice,
    receipt,
    proof,
    withdraw: withdrawal(choice),
    ...(live && fate._tag === "live"
      ? { signal: { entry, pid: fate.pid, position: live.position, revision: live.revision } }
      : {}),
  });
  const key = EntryId.make(to.id);
  const winner = appendChecked(
    ledger,
    tx,
    endings,
    key,
    { type: "ending", body },
    host.identity,
    check,
  );
  for (const { name, id } of [choice.target, ...choice.owned]) {
    const { life } = Result.getOrThrow(ProcessLedger.registration(tx, name));
    if (life.holder?.id !== id || life.stopping) throw new Error("changed stopping operation");
    appendChecked(
      ledger,
      tx,
      ProcessLedger.streamOf(name),
      EntryId.make("stopping:" + id),
      {
        type: "stopping",
        body: { _tag: "stopping", process: name, id, operation: receipt },
      },
      host.identity,
      (draft) => Equal.equals(Option.getOrThrow(draft.get(endings, key)).body, body),
    );
  }
  Result.getOrThrow(tx.append(pauses, receipt, { type: "ending", body: { id: to.id } }));
  return ControlOutcome.cases.ending.make({
    action: claim.request.action,
    name: claim.request.name,
    entry: receipt,
    position: winner.position,
    revision: winner.revision,
  });
}

export function validate(tx: Transaction, row: Entry) {
  const { choice, proof, receipt, signal: sent, withdraw } = decode(row.body);
  const { claim } = choice;
  const { to } = claim.request;
  const identity = { _tag: "stamped", senders: claim.senders };
  const metadata = { identity, writer, ...buildOf(row.metadata) };
  const original = Option.getOrThrow(tx.get(confirmations, receipt));
  const record = Option.getOrThrow(tx.get(controls, receipt));
  const expected = ControlOutcome.cases.ending.make({
    entry: receipt,
    position: row.position,
    revision: row.revision,
    name: claim.request.name,
    action: claim.request.action,
  });
  if (
    row.stream !== endings ||
    row.type !== "ending" ||
    row.id !== EntryId.make(to.id) ||
    receipt !== keyOf(claim) ||
    original.type !== "choice" ||
    !Equal.equals(original.metadata, { identity, writer, ...buildOf(original.metadata) }) ||
    !Equal.equals(original.body, choice) ||
    original.position >= row.position ||
    record.position <= row.position ||
    record.type !== "job" ||
    !Equal.equals(row.metadata, metadata) ||
    !Equal.equals(record.metadata, metadata) ||
    !Equal.equals(record.body, { claim, decision: expected }) ||
    !Equal.equals(withdraw, withdrawal(choice)) ||
    choice.policy._tag !== proof._tag ||
    (proof._tag === "passkey" &&
      (proof.reference !== receipt || proof.human !== claim.senders[0].actsFor))
  )
    throw new Error("invalid ending receipt");
  const exit = Option.getOrUndefined(tx.get(ProcessLedger.SIGNALS, signalId(receipt)));
  if (sent) {
    const body = signal(choice, sent.pid);
    if (
      !exit ||
      sent.entry !== exit.id ||
      exit.position >= row.position ||
      exit.position !== sent.position ||
      exit.revision !== sent.revision ||
      exit.type !== body.type ||
      !Equal.equals(exit.metadata, { ...metadata, ...body.metadata }) ||
      !Equal.equals(exit.body, body.body)
    )
      throw new Error("invalid ending signal");
  } else if (exit) throw new Error("unexpected ending signal");
  const remaining = [choice.target, ...choice.owned].filter(
    ({ id, name, position, version, parent, shutdown }) => {
      const stream = ProcessLedger.streamOf(name);
      const marked = Option.getOrThrow(tx.get(stream, EntryId.make("stopping:" + id)));
      const { original, effective, starts, released, life } = Result.getOrThrow(
        ProcessLedger.registration(tx, name, id),
      );
      if (
        !original ||
        effective(original).version !== version ||
        original.parent?.id !== parent ||
        original.shutdown !== shutdown ||
        !starts.some((s) => s.position === position && s.start.id === id) ||
        marked.type !== "stopping" ||
        marked.position <= row.position ||
        marked.position >= record.position ||
        !Equal.equals(marked.metadata, metadata) ||
        !Equal.equals(marked.body, { _tag: "stopping", process: name, id, operation: receipt }) ||
        (!released && (life.holder?.id !== id || life.stopping !== receipt))
      )
        throw new Error("invalid stopping operation");
      return !released;
    },
  );
  const held = new Set(remaining.map(({ id }) => id));
  if (remaining.some(({ id, parent }) => id !== to.id && !held.has(parent)))
    throw new Error("parent released early");
  return {
    choice,
    remaining,
    decision: remaining.length ? expected : { ...expected, _tag: "ended" as const },
  };
}

/** Every ending with work left, of all that are saved or of the given rows. */
export function pending(tx: Transaction, saved = Result.getOrThrow(rows(tx, endings))) {
  return saved.map((row) => validate(tx, row)).filter((e) => e.remaining.length > 0);
}

/** Before any work resumes: index the steps that an earlier version started, and answer what each saved stop or kill still owes. */
export const reopened = Effect.fnUntraced(function* (ledger: Ledger["Service"]) {
  const histories = yield* ProcessLedger.registrationsOn(ledger);
  return yield* ledger.transaction((tx) => {
    for (const { starts } of histories)
      for (const { start, position } of starts) indexChild(tx, start, position);
    return operations(tx);
  });
});

/** What each job with a saved stop or kill still owes, for the guard of a registry that opens. A child of a killed job is only stopped. */
function operations(tx: Transaction): ReadonlyMap<string, "stop" | "kill"> {
  return new Map(
    pending(tx).flatMap(({ choice, remaining, decision }) =>
      remaining.map(
        (job) =>
          [
            decision.entry + ":" + job.id,
            job.id === choice.target.id ? choice.claim.request.action : "stop",
          ] as const,
      ),
    ),
  );
}
