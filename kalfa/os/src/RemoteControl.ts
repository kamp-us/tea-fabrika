import { read as parse } from "@kalfa/fabsh";
import { ControlOutcome, JobRequest, PauseRequest } from "@kalfa/kernel";
import { child, EntryName, type Ledger } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Effect, Equal, Option, Result, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { controls } from "./Control.ts";
import type { ControlAuthority } from "./ControlAdmission.ts";
import { resolveJob } from "./Job.ts";
import { type Read, reader } from "./Read.ts";
import { Operation, type Outcome } from "./RoutingLedger.ts";
import { failure, keyOf, type SendFailed } from "./Send.ts";
import { strict } from "./TreeLedger.ts";

const stream = "os/remote-controls";
const Record = Schema.Struct({
  device: Process.Id,
  issuer: Process.Id,
  line: Operation.cases.prepareControl,
  ask: Schema.Union([JobRequest, PauseRequest]),
});
const load = Schema.decodeUnknownSync(Record, strict);
const referenceOf = (
  issuer: typeof Process.Id.Type,
  line: typeof Operation.cases.prepareControl.Type,
) => child(EntryName.make(line.prompt), keyOf({ issuer, local: line.local }));
const missing: Outcome = {
  _tag: "controlReply",
  reply: ControlOutcome.cases.refused.make({ reason: "NoProcess" }),
};
type Settings = Parameters<typeof controls>;
export const remoteControl = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  computer: Settings[0],
  root: typeof Process.Id.Type,
  device: typeof Process.Id.Type,
  chain: Settings[1],
  op: Extract<Operation, { _tag: "prepareControl" | "decideControl" | "readControl" }>,
  /** The job that holds this name in the room now, among those these senders may see. */
  named: (read: Read, name: string) => Effect.Effect<PauseRequest["to"] | undefined, SendFailed>,
  authority?: ControlAuthority,
): Effect.fn.Return<Outcome, SendFailed> {
  const reference = op._tag === "prepareControl" ? referenceOf(device, op) : op.reference;
  const view = reader(ledger, computer.project, computer.place, chain);
  const token = child(EntryName.make("attempt"), reference);
  const row = yield* ledger
    .transaction((tx) => Option.getOrUndefined(tx.get(stream, reference)))
    .pipe(Effect.mapError((cause) => failure("unavailable", cause)));
  const previous = row && load(row.body);
  const line = op._tag === "prepareControl" ? op : previous?.line;
  if (!line || !Equal.equals(line.agent, op.agent) || referenceOf(device, line) !== reference)
    return yield* failure("denied");
  if (
    previous &&
    (previous.device !== device ||
      !Equal.equals(previous.line, line) ||
      row.type !== "prepared" ||
      !Equal.equals(row.metadata.identity, { _tag: "stamped", senders: chain }))
  )
    return yield* failure("denied");
  const { read } = yield* view.resume(line.pin).pipe(Effect.mapError(() => failure("denied")));
  const issuer = previous?.issuer ?? Process.Id.make(SecureRandom.uuidV4Unsafe());
  const { nodes, faults } = parse(line.source, line.entry);
  const node = nodes[0];
  if (
    faults.length ||
    nodes.length !== 1 ||
    node?._tag !== "control" ||
    (!node.yes && line.question)
  )
    return yield* failure("invalid");
  const bound = yield* controls(computer, chain, authority);
  const ready = { _tag: "controlPrepared", reference } as const;
  if (node.action === "pause" || node.action === "resume") {
    if (!previous) {
      const name = node.actor.text;
      const to = yield* named(read, name);
      if (!to) return missing;
      const ask: PauseRequest = { _tag: node.action, local: line.local, name, to };
      // A second request for this same line keeps the job that the first one found.
      yield* ledger
        .transaction((tx) => {
          if (Option.isNone(tx.get(stream, reference)))
            Result.getOrThrow(
              tx.append(stream, reference, {
                type: "prepared",
                body: { issuer, device, line, ask },
              }),
            );
        })
        .pipe(Effect.mapError((cause) => failure("unavailable", cause)));
      return ready;
    }
    const { ask } = previous;
    if (ask._tag === "job") return yield* failure("denied");
    if (op._tag !== "decideControl") {
      const decided = yield* ledger
        .transaction((tx) =>
          Option.isSome(tx.get("os/controls", keyOf({ issuer, local: line.local }))),
        )
        .pipe(Effect.mapError((cause) => failure("unavailable", cause)));
      if (!decided) return ready;
    }
    const reply = yield* bound
      .forRunner(ledger, issuer, root)(line.source, line.entry, ask)
      .pipe(Effect.mapError((error) => failure(error.reason)));
    return { _tag: "controlReply", reply };
  }
  if (previous?.ask._tag === "pause" || previous?.ask._tag === "resume")
    return yield* failure("denied");
  if (!previous) {
    const { text } = node.actor;
    const acquired = yield* ledger
      .transaction((tx) => {
        if (!Schema.is(Process.Name)(text) && !resolveJob(tx, read.room, text, root)) return;
        if (Option.isSome(tx.get(stream, token))) return false;
        Result.getOrThrow(tx.append(stream, token, { type: "attempt", body: { issuer, device } }));
        return true;
      })
      .pipe(Effect.mapError((cause) => failure("unavailable", cause)));
    if (acquired === undefined) return missing;
    if (!acquired) return yield* failure("conflict");
  }
  const ask =
    previous?.ask ??
    (yield* bound
      .bind(ledger, issuer, root, {
        _tag: "job",
        local: line.local,
        room: read.room,
        name: node.actor.text,
        action: node.action,
        choice: !node.yes
          ? { _tag: "ask" }
          : line.question
            ? { _tag: "answer", question: line.question }
            : { _tag: "fresh" },
      })
      .pipe(Effect.mapError((error) => failure(error.reason))));
  if (!ask) return missing;
  if (previous) {
    const recorded = yield* ledger
      .transaction((tx) => {
        const key = keyOf({ issuer, local: line.local });
        const fact = Option.getOrThrow(tx.get("os/bindings", key));
        if (
          !Equal.equals(fact.body, {
            project: computer.project,
            computer: computer.place,
            senders: chain,
            issuer,
            request: ask,
          })
        )
          throw new Error("invalid bound control");
        const prior = Option.isSome(tx.get("os/controls", key));
        if (!prior && !Option.isSome(tx.get("os/confirmations", key)))
          throw new Error("incomplete control");
        return prior;
      })
      .pipe(Effect.mapError((cause) => failure("unavailable", cause)));
    if (!recorded && op._tag !== "decideControl") return ready;
  }
  const reply = yield* (
    op._tag === "decideControl"
      ? bound.forRunner(ledger, issuer, root)(line.source, line.entry, ask)
      : bound.prepare(ledger, issuer, root, ask)
  ).pipe(Effect.mapError((error) => failure(error.reason)));
  if (!previous)
    yield* ledger
      .append(stream, reference, { type: "prepared", body: { issuer, device, line, ask } })
      .pipe(Effect.mapError((cause) => failure("unavailable", cause)));
  return reply ? { _tag: "controlReply", reply } : ready;
});
