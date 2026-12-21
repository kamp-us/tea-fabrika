import { createHash } from "node:crypto";

import { ProjectId, Sender } from "@kalfa/identity";
import { type Ledger, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Equal, Result, Schema } from "effect";

import { Request } from "./Fabsh.ts";
import { canonical, Decision, failure, keyOf } from "./Send.ts";
import { rows, strict } from "./TreeLedger.ts";

export const Binding = Schema.Struct({
  project: ProjectId,
  root: Process.Id,
  issuer: Process.Id,
  prefix: Schema.NonEmptyString,
  grant: Schema.NonEmptyString,
  sender: Sender.cases.computer,
});
export type Binding = typeof Binding.Type;
export const Submission = Schema.Struct({
  to: ProcessLedger.Addressed.fields.to,
  local: Program.DeliveryId,
  message: Schema.Json,
  agent: Schema.optionalKey(Sender.cases.agent),
});
export type Submission = typeof Submission.Type;
export const Owner = Schema.TaggedUnion({
  project: { project: ProjectId, root: Process.Id },
  personal: Binding.fields,
});
export type Owner = typeof Owner.Type;
export const Call = Schema.Struct({
  origin: Owner,
  owner: Owner,
  send: ProcessLedger.Addressed.fields.send,
  senders: Schema.NonEmptyArray(Sender),
  to: ProcessLedger.Addressed.fields.to,
  message: Schema.Json,
  checked: Schema.optionalKey(Request),
});
export type Call = typeof Call.Type;
export const Reply = Schema.Union([
  Decision,
  Schema.TaggedStruct("pending", {}),
  Schema.TaggedStruct("failed", {
    reason: Schema.Literals(["unauthenticated", "invalid", "conflict", "unavailable", "denied"]),
  }),
]);
const Range = Schema.Struct({ start: Schema.Natural, end: Schema.Natural });
export const Operation = Schema.TaggedUnion({
  submit: { request: Submission },
  route: { owner: Owner, request: Submission },
  receive: {},
  complete: { call: Call, decision: Decision },
  prepare: {
    agent: Submission.fields.agent,
    prompt: Process.Id,
    path: Schema.NonEmptyString,
    line: Schema.Struct({
      id: Program.DeliveryId,
      entry: Schema.Literals(["prompt", "exec"]),
      source: Schema.String,
      choices: Schema.Array(
        Schema.Struct({ name: Schema.String, room: Schema.String, origin: Range }),
      ),
    }),
  },
  commit: {
    send: Call.fields.send,
    fingerprint: Schema.NonEmptyString,
    agent: Submission.fields.agent,
  },
});
export type Operation = typeof Operation.Type;
export const Outcome = Schema.Union([
  Reply,
  Schema.TaggedStruct("deliver", { calls: Schema.Array(Call) }),
  Schema.TaggedStruct("prepared", { call: Call }),
  Schema.TaggedStruct("local", {}),
  Schema.TaggedStruct("confirmationRequired", {}),
]);
export type Outcome = typeof Outcome.Type;
export const fingerprint = (data: Schema.Json) =>
  createHash("sha256").update(canonical(data)).digest("hex");

const Row = Schema.Struct({
  call: Call,
  decision: Schema.optionalKey(Decision),
  prompt: Schema.optionalKey(Process.Id),
  fingerprint: Schema.String,
});
const read = Schema.decodeUnknownSync(Row, strict);
type Item = Omit<typeof Row.Type, "fingerprint">;
type Stream = "outgoing" | "dispatched" | "forward" | "completed" | "prepared" | "answers";

export const validDecision = (call: Call, decision: typeof Decision.Type) =>
  Decision.match(decision, {
    accepted: ({ stream }) => stream === InboxLedger.streamOf(call.to.name),
    refused: () => true,
  });

function history(tx: Transaction, stream: Stream) {
  const entries = new Map<string, Item>();
  for (const row of Result.getOrThrow(rows(tx, "os/" + stream))) {
    const { fingerprint: hash, ...item } = read(row.body);
    const { call, decision, prompt } = item;
    const { owner, origin, senders, send, checked } = call;
    const identity = { _tag: "stamped", senders };
    if (
      row.type !== stream ||
      row.id !== keyOf(send) ||
      entries.has(row.id) ||
      !Equal.equals(row.metadata.writer, { _tag: "runner" }) ||
      !Equal.equals(row.metadata.identity, identity) ||
      fingerprint(item) !== hash ||
      owner.project !== origin.project ||
      owner.root !== origin.root ||
      (Owner.guards.personal(origin) && !Equal.equals(senders.at(-1), origin.sender)) ||
      (!checked &&
        send.issuer !==
          Owner.match(origin, { personal: (o) => o.issuer, project: (o) => o.root })) ||
      (checked &&
        (!Owner.guards.project(owner) ||
          !Equal.equals(checked.to, call.to) ||
          !Equal.equals(checked.message, call.message))) ||
      (stream === "prepared") !== (prompt !== undefined) ||
      (stream === "completed" || stream === "answers") !== (decision !== undefined) ||
      (decision && !validDecision(call, decision))
    )
      throw new Error("invalid routing entry");
    entries.set(row.id, item);
  }
  return entries;
}

export function mail(ledger: Ledger["Service"]) {
  const transaction = <A>(step: Parameters<typeof ledger.transaction<A>>[0]) =>
    ledger.transaction(step).pipe(
      Effect.mapError((cause) => failure("unavailable", cause)),
      Effect.catchDefect((cause) => Effect.fail(failure("unavailable", cause))),
    );
  const all = (stream: Stream) => transaction((tx) => history(tx, stream));
  const put = (stream: Stream, proposed: Item) =>
    transaction((tx) => {
      const existing = history(tx, stream);
      // Choose the prompt issuer in the transaction that first records it.
      // Two connections can prepare different lines of the same prompt.
      let item = proposed;
      if (stream === "prepared") {
        const prior = [...existing.values()].find(
          (row) =>
            row.prompt === proposed.prompt && Equal.equals(row.call.origin, proposed.call.origin),
        );
        if (prior) {
          const { call } = proposed;
          item = {
            ...proposed,
            call: { ...call, send: { ...call.send, issuer: prior.call.send.issuer } },
          };
        }
      }
      const key = keyOf(item.call.send);
      const previous = existing.get(key);
      if (previous)
        return Equal.equals(previous, item)
          ? Result.succeed(previous.call)
          : Result.fail(failure("conflict"));
      const append = (name: Stream) =>
        Result.getOrThrow(
          tx.append("os/" + name, key, {
            type: name,
            body: { ...item, fingerprint: fingerprint(item) },
          }),
        );
      if (stream === "completed" || stream === "answers") {
        const source = history(tx, stream === "completed" ? "forward" : "dispatched").get(key);
        if (!Equal.equals(source?.call, item.call)) return Result.fail(failure("conflict"));
      }
      append(stream);
      if (stream === "outgoing") append("dispatched");
      return Result.succeed(item.call);
    }).pipe(Effect.flatMap(Effect.fromResult));
  const pending = (where: "forward" | "outgoing") =>
    transaction((tx) => {
      const work = history(tx, where);
      if (where === "outgoing") {
        const dispatch = history(tx, "dispatched");
        if (!Equal.equals([...work], [...dispatch])) throw new Error("missing dispatch");
      }
      const saved = history(tx, where === "forward" ? "completed" : "answers");
      for (const [key, item] of saved) {
        if (!Equal.equals(work.get(key)?.call, item.call)) throw new Error("detached decision");
        work.set(key, item);
      }
      return work;
    });
  return { put, all, pending };
}
