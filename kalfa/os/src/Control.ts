import { check } from "@kalfa/fabsh";
import { type ProjectId, type Sender } from "@kalfa/identity";
import { control, ControlDoor, ControlFailed, ControlOutcome, ProcessControl } from "@kalfa/kernel";
import { type Entry, type Ledger, type Transaction } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { type Array, Effect, Equal, Option, Redacted, Result, Schema } from "effect";

import { readersOf } from "./Access.ts";
import { answerKind } from "./Answer.ts";
import {
  endedJobs,
  sendRisks,
  submitJob,
  prepareJob,
  bindJob,
  settle,
  type Binding,
} from "./Confirmation.ts";
import {
  admission,
  buildOf,
  authorize,
  Claim,
  type ControlAuthority,
  Evidence,
  type Host,
  keyOf,
  message,
  signalId,
  writer,
} from "./ControlAdmission.ts";
import { decidePause, inspection } from "./Pause.ts";
import { access } from "./Read.ts";
import { strict } from "./TreeLedger.ts";
import { identityOf } from "./Writers.ts";

const stream = "os/controls";
const Saved = Schema.Struct({
  claim: Claim,
  decision: Schema.Union([ControlOutcome.cases.accepted, ControlOutcome.cases.refused]),
  evidence: Schema.optionalKey(Evidence),
});
type Saved = typeof Saved.Type;
const saved = Schema.decodeUnknownSync(Saved, strict);
const failure = (reason: ControlFailed["reason"], cause?: unknown) =>
  new ControlFailed({ reason, cause: Redacted.make(cause) });
const unavailable = (cause: unknown) => failure("unavailable", cause);
const denied = ControlOutcome.cases.refused.make({ reason: "denied" });
const noProcess = ControlOutcome.cases.refused.make({ reason: "NoProcess" });
const stable = ({ senders, ...rest }: Claim) => ({ ...rest, senders: readersOf(senders) });

function recover(tx: Transaction, row: Entry) {
  const { claim, decision, evidence } = saved(row.body);
  const { identity } = row.metadata;
  if (
    !identity ||
    !Equal.equals(row.metadata, { writer, identity, ...buildOf(row.metadata) }) ||
    row.stream !== stream ||
    row.type !== "decision" ||
    row.id !== keyOf(claim)
  )
    throw new Error("invalid control receipt");
  const signal = Option.getOrUndefined(tx.get(ProcessLedger.SIGNALS, signalId(claim)));
  if (decision._tag === "accepted") {
    if (!evidence || !signal) throw new Error("missing control evidence");
    const expected = message(claim, evidence);
    if (
      signal.id !== decision.entry ||
      signal.id !== signalId(claim) ||
      signal.stream !== ProcessLedger.SIGNALS ||
      signal.revision !== decision.revision ||
      signal.position !== decision.position ||
      signal.position >= row.position ||
      signal.type !== expected.type ||
      !Equal.equals(signal.body, expected.body) ||
      !Equal.equals(signal.metadata, {
        ...expected.metadata,
        identity,
        writer,
        ...buildOf(row.metadata),
      })
    )
      throw new Error("control receipt does not match signal");
  } else if (evidence || signal) throw new Error("refused control has a signal");
  return { claim, decision, identity };
}

function keep(tx: Transaction, body: Saved) {
  const result = tx.append(stream, keyOf(body.claim), { type: "decision", body });
  if (Result.isFailure(result)) throw result.failure;
  return body.decision;
}

function decide(tx: Transaction, host: Host, claim: Claim) {
  const {
    project,
    senders,
    request: { to },
  } = claim;
  const current = access(tx, project, senders);
  if (Result.isFailure(current))
    return failure(
      current.failure.reason === "unavailable" ? "unavailable" : "unauthenticated",
      current.failure,
    );
  const { gate } = current.success;
  const previous = Option.getOrUndefined(tx.get(stream, keyOf(claim)));
  if (previous) {
    if (previous.type === "job" || previous.type === "pause") return failure("conflict");
    const record = recover(tx, previous);
    if (!Equal.equals(stable(record.claim), stable(claim))) return failure("conflict");
    if (Result.isFailure(gate.check(to.room, "read"))) return denied;
    return record;
  }
  const id = signalId(claim);
  if (Option.isSome(tx.get(ProcessLedger.SIGNALS, id)))
    return unavailable(new Error("orphan exit"));
  if (Result.isFailure(gate.check(to.room, "read"))) return keep(tx, { claim, decision: denied });
  const read = ProcessLedger.registration(tx, to.name);
  if (Result.isFailure(read)) return unavailable(read.failure);
  const { holder, fate } = read.success.life;
  if (
    holder?.id !== to.id ||
    holder.room !== to.room ||
    fate._tag !== "live" ||
    fate.id !== to.id ||
    fate.pid !== to.pid ||
    fate.place !== to.computer
  )
    return keep(tx, { claim, decision: noProcess });
  const approved = authorize(host, claim, tx, current.success);
  if (Result.isFailure(approved))
    return approved.failure === "unavailable"
      ? unavailable(approved.failure)
      : keep(tx, { claim, decision: denied });
  const evidence = approved.success;
  const signal = tx.append(ProcessLedger.SIGNALS, id, message(claim, evidence));
  if (Result.isFailure(signal)) throw signal.failure;
  const { position, revision } = signal.success;
  return keep(tx, {
    claim,
    evidence,
    decision: { _tag: "accepted", entry: id, position, revision },
  });
}

const stamp = Effect.fnUntraced(function* (senders: Claim["senders"]) {
  const fill = yield* identityOf(senders);
  return Option.getOrThrow(fill({ type: "exit", body: null }));
});

function door(
  ledger: Ledger["Service"],
  host: Host,
  issuer: Claim["issuer"],
  root: Claim["issuer"],
) {
  const { project, computer, senders } = host;
  return ControlDoor.of({
    submit: Effect.fnUntraced(
      function* (request): Effect.fn.Return<ControlOutcome, ControlFailed> {
        if ("choice" in request) return yield* submitJob(ledger, host, issuer, root, request);
        const { answer: result } = yield* ledger
          .transaction((tx) => ({
            answer:
              "_tag" in request
                ? decidePause(tx, host, issuer, root, request)
                : decide(tx, host, { project, computer, senders, issuer, request }),
          }))
          .pipe(
            Effect.catchTag("AdmissionRefused", (cause) =>
              cause.admission === ProcessLedger.ExitAdmission.key && cause.reason === "denied"
                ? Effect.succeed({ answer: denied })
                : Effect.fail(cause),
            ),
            Effect.mapError(unavailable),
          );
        if ("decision" in result) {
          if (!Equal.equals(result.identity, yield* stamp(result.claim.senders)))
            return yield* unavailable(new Error("invalid control actor"));
          return result.decision;
        }
        if (result._tag === "ControlFailed") return yield* result;
        return result;
      },
      Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
    ),
  });
}

type Tail<T extends readonly unknown[]> = T extends readonly [unknown, ...infer R] ? R : never;
const decode = Schema.decodeUnknownResult(ProcessControl, strict);
const choices = { programs: new Map(), actors: new Map() };
export const controls = Effect.fnUntraced(function* (
  { project, place }: { project: ProjectId; place: typeof Process.Place.Type },
  source: Array.NonEmptyReadonlyArray<Sender>,
  authority?: ControlAuthority,
) {
  const senders = structuredClone(source);
  const host = { project, computer: place, senders, identity: yield* stamp(senders), authority };
  const forRunner = (ledger: Ledger["Service"], issuer: Claim["issuer"], root = issuer) => {
    const installed = door(ledger, host, issuer, root);
    return (
      line: string,
      mode: "prompt" | "exec",
      input: ProcessControl,
    ): Effect.Effect<ControlOutcome, ControlFailed> => {
      if ((mode !== "prompt" && mode !== "exec") || typeof line !== "string")
        return Effect.fail(failure("invalid"));
      const request = decode(input);
      if (Result.isFailure(request)) return Effect.fail(failure("invalid", request.failure));
      const read = check(line, mode, choices);
      if (Result.isFailure(read)) return Effect.fail(failure("invalid", read.failure));
      const nodes = read.success._tag === "syntax" ? read.success.reading.nodes : [];
      const node = nodes[0];
      if (
        nodes.length !== 1 ||
        node?._tag !== "control" ||
        node.actor.text !==
          ("_tag" in request.success ? request.success.name : request.success.to.name) ||
        node.action !==
          ("action" in request.success ? request.success.action : request.success._tag) ||
        ("choice" in request.success && !!node.yes === (request.success.choice._tag === "ask"))
      )
        return Effect.fail(failure("invalid"));
      if (!("_tag" in request.success) && !node.yes)
        return Effect.succeed({ _tag: "confirmationRequired" });
      return control(request.success).pipe(Effect.provideService(ControlDoor, installed));
    };
  };
  const bind = (
    ledger: Ledger["Service"],
    issuer: Claim["issuer"],
    root: Claim["issuer"],
    input: Binding,
  ) => bindJob(ledger, host, issuer, root, input);
  const prepare = (
    ledger: Ledger["Service"],
    issuer: Claim["issuer"],
    root: Claim["issuer"],
    input: Parameters<typeof prepareJob>[4],
  ) => prepareJob(ledger, host, issuer, root, input);
  const ended = (tx: Transaction, room: string) => endedJobs(tx, host, room);
  const answer = <Placed extends Result.Result<unknown, unknown>>(
    on: Omit<Parameters<typeof answerKind<Placed>>[0], "host">,
    ...rest: Tail<Parameters<typeof answerKind<Placed>>>
  ) => settle(on.tx, host, answerKind({ ...on, host }, ...rest));
  const risks = (tx: Transaction, id: Claim["issuer"]) => sendRisks(tx, host, id);
  return {
    answer,
    ended,
    risks,
    bind,
    prepare,
    inspect: inspection(host),
    mayStop: admission(host),
    forRunner,
  };
});
