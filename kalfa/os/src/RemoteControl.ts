import { read as parse } from "@kalfa/fabsh";
import { child, EntryName, type Ledger } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Effect, Equal, Option, Result, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { controls } from "./Control.ts";
import type { ControlAuthority } from "./ControlAdmission.ts";
import { Read, reader } from "./Read.ts";
import { Operation, type Outcome } from "./RoutingLedger.ts";
import { failure, keyOf, type SendFailed } from "./Send.ts";
import { strict } from "./TreeLedger.ts";

const stream = "os/remote-controls";
const Record = Schema.Struct({
  device: Process.Id,
  issuer: Process.Id,
  line: Operation.cases.prepareControl,
  read: Read,
});
const load = Schema.decodeUnknownSync(Record, strict);
const referenceOf = (
  issuer: typeof Process.Id.Type,
  line: typeof Operation.cases.prepareControl.Type,
) => child(EntryName.make(line.prompt), keyOf({ issuer, local: line.local }));
type Settings = Parameters<typeof controls>;
export const remoteControl = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  computer: Settings[0],
  root: typeof Process.Id.Type,
  device: typeof Process.Id.Type,
  chain: Settings[1],
  op: Extract<Operation, { _tag: "prepareControl" | "decideControl" | "readControl" }>,
  authority?: ControlAuthority,
): Effect.fn.Return<Outcome, SendFailed> {
  const reference = op._tag === "prepareControl" ? referenceOf(device, op) : op.reference;
  const view = reader(ledger, computer.project, computer.place, chain);
  const input =
    op._tag === "prepareControl"
      ? {
          device,
          issuer: Process.Id.make(SecureRandom.uuidV4Unsafe()),
          line: op,
          read: (yield* view.open(op.path).pipe(Effect.mapError(() => failure("denied")))).read,
        }
      : undefined;
  const original = yield* ledger
    .transaction((tx) => {
      const row = Option.getOrUndefined(tx.get(stream, reference));
      if (row) {
        if (
          row.type !== "prepared" ||
          !Equal.equals(row.metadata.identity, { _tag: "stamped", senders: chain })
        )
          return;
        return load(row.body);
      }
      if (!input) return;
      Result.getOrThrow(tx.append(stream, reference, { type: "prepared", body: input }));
      return input;
    })
    .pipe(Effect.mapError((cause) => failure("unavailable", cause)));
  if (
    !original ||
    original.device !== device ||
    referenceOf(device, original.line) !== reference ||
    !Equal.equals(op.agent, original.line.agent)
  )
    return yield* failure("denied");
  const { line, issuer, read } = original;
  if (input && (!Equal.equals(input.line, line) || !Equal.equals(input.read, read)))
    return yield* failure("conflict");
  yield* view.resume(read).pipe(Effect.mapError(() => failure("denied")));
  const { nodes, faults } = parse(line.source, line.entry);
  const node = nodes[0];
  if (
    faults.length ||
    nodes.length !== 1 ||
    node?._tag !== "control" ||
    (node.action !== "kill" && node.action !== "stop") ||
    (!node.yes && line.question)
  )
    return yield* failure("invalid");
  const bound = yield* controls(computer, chain, authority);
  const ask = yield* bound
    .bind(ledger, issuer, root, {
      _tag: "job",
      local: line.local,
      room: read.room,
      name: Process.Name.make(node.actor.text),
      action: node.action,
      choice: !node.yes
        ? { _tag: "ask" }
        : line.question
          ? { _tag: "answer", question: line.question }
          : { _tag: "fresh" },
    })
    .pipe(Effect.mapError((error) => failure(error.reason)));
  const reply = yield* (
    op._tag === "decideControl"
      ? bound.forRunner(ledger, issuer, root)(line.source, line.entry, ask)
      : bound.prepare(ledger, issuer, root, ask)
  ).pipe(Effect.mapError((error) => failure(error.reason)));
  return reply ? { _tag: "controlReply", reply } : { _tag: "controlPrepared", reference };
});
