import { checkWithin } from "@kalfa/fabsh";
import type { Row } from "@kalfa/fabsh/terminal";
import type { Sender } from "@kalfa/identity";
import { type Ledger, Revision, type Transaction } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { type Array as Arrays, Effect, Equal, Option, Result, Schema } from "effect";

import { borrows, lookWith, scriptLines } from "./BorrowedLines.ts";
import { toldOf } from "./Connections.ts";
import { toldOff } from "./Disconnect.ts";
import type { Request } from "./Fabsh.ts";
import { declaration as Launch } from "./InterpreterBuild.ts";
import { Input } from "./programs/Flow.ts";
import { Read } from "./Read.ts";
import { enter, flowStart, join, unavailable } from "./Requests.ts";
import { stepDecision, type Rooms } from "./RoomFlow.ts";
import { contractOf, scriptStart } from "./Script.ts";
import { type authenticate, failure, keyOf, permitted, type SendFailed, verify } from "./Send.ts";
import { SendDoor } from "./Tree.ts";
import { strict } from "./TreeLedger.ts";

const { send } = ProcessLedger.Addressed.fields;
type Send = typeof send.Type;
export const Query = Schema.Struct({ read: Read, keys: Schema.Array(send) });
const WorstCase = Schema.TaggedUnion({ known: { rounds: Schema.Natural }, unknown: {} });
const Report = Schema.TaggedUnion({
  waiting: { send },
  quiet: { send },
  started: {
    send,
    id: Process.Id,
    name: Schema.NonEmptyString,
    at: Schema.Int,
    worstCase: WorstCase,
  },
  /** What the room answered a typed connection, or a `disconnect` that came second. Only its sender reads it. */
  connection: { send, at: Schema.Int, text: Schema.NonEmptyString },
});
type Report = typeof Report.Type;
type Started = typeof Report.cases.started.Type | typeof Report.cases.connection.Type;
export const Reply = Schema.TaggedStruct("starts", { read: Read, reports: Schema.Array(Report) });
/** Ask only for this prompt's own sends. Each key gets one report, in the same order. */
export type ReadStarts<R = never> = (
  read: Read,
  keys: readonly Send[],
) => Effect.Effect<readonly Report[], SendFailed, R>;
type Computer = Parameters<typeof authenticate>[2];
type Chain = Arrays.NonEmptyReadonlyArray<Sender>;
type Found = { readonly report: Report; readonly record?: Parameters<typeof verify>[0] };

// Missing, hidden and mismatched evidence all look the same to the caller. A later read may differ.
const waiting = (send: Send): Found => ({ report: { _tag: "waiting", send } });
function find(
  tx: Transaction,
  view: ReturnType<typeof enter>,
  computer: Computer,
  chain: Chain,
  { room }: Read,
  executable: Rooms["executable"] | undefined,
  send: Send,
): Found {
  const row = Option.getOrUndefined(tx.get("os/sends", keyOf(send)));
  if (!row) return waiting(send);
  const saved = Option.getOrUndefined(tx.get("os/steps", row.id));
  const decision = saved && { row: saved, step: stepDecision(saved) };
  const joined = join(tx, row, computer, room, decision);
  if (
    !joined ||
    !Equal.equals(joined.record.saved.send, send) ||
    !Equal.equals(joined.senders, chain) ||
    !permitted(tx, joined.record, view.readers[0])
  )
    return waiting(send);
  const { record, denied, target, start, original } = joined;
  const quiet: Found = { record, report: { _tag: "quiet", send } };
  const edge = target && !denied && Option.getOrUndefined(edgeOf(record.message));
  if (edge && target.name.startsWith("rooms/")) {
    const { _tag, ...line } = edge;
    const told = toldOf(tx, { executable: (start) => executable?.(start) }, target, row.id, line);
    return told ? { record, report: { _tag: "connection", send, ...told } } : waiting(send);
  }
  const removal = target && !denied && Option.getOrUndefined(removalOf(record.message));
  if (removal && target.name.startsWith("rooms/")) {
    const told = toldOff(tx, target, row.id, Revision.make(removal.connection));
    if (told === "waiting") return waiting(send);
    return told === "quiet" ? quiet : { record, report: { _tag: "connection", send, ...told } };
  }
  if (!target || denied || !start) return quiet;
  if (!decision) return waiting(send);
  if (!original) return quiet;
  if (
    !view.readable(start) ||
    original.room !== room ||
    original.place !== computer.place ||
    original.parent?.id !== target.id ||
    original.parent.process !== target.name
  )
    return waiting(send);
  const program = executable?.(original);
  if (!program) return waiting(send);
  const script = scriptStart(program);
  if (!script) return quiet;
  // The total describes every script inside this one, so each of their rooms must be readable too.
  // It covers owned steps alone. A borrowed connection needs its own proof.
  const launch = Schema.decodeUnknownSync(Launch, strict)(original.args);
  if (launch.borrowed.length || !launch.selections.every((s) => view.allowed(s.room)))
    return waiting(send);
  // A script may fill the role of a script it calls with a step of its own.
  const look = lookWith(script.contract.paths.rest);
  const lines = scriptLines(
    tx,
    { executable: (start) => executable?.(start), contractOf },
    script.contract,
    [],
    look,
  );
  const checked =
    lines &&
    Result.flatMap(lines, ({ paths }) =>
      borrows(paths) ? checkWithin(paths, {}, look.work) : lines,
    );
  if (!checked || Result.isFailure(checked)) return waiting(send);
  return {
    record,
    report: {
      _tag: "started",
      send,
      id: original.id,
      name: start.alias ?? start.start.program.name,
      at: decision.row.arrivedAt,
      worstCase: checked.success.worstCase,
    },
  };
}

/** The accepting computer reads each saved start with the caller's current access. */
export function startReader(
  ledger: Ledger["Service"],
  computer: Computer,
  chain: Chain,
  executable: Rooms["executable"] | undefined,
): ReadStarts<SendDoor> {
  return Effect.fnUntraced(
    function* (read, keys) {
      const query = yield* Schema.decodeUnknownEffect(
        Query,
        strict,
      )({ read, keys }).pipe(Effect.mapError((cause) => failure("invalid", cause)));
      const door = yield* SendDoor;
      const lookup = ledger
        .transaction((tx) =>
          Result.try({
            try: () => {
              const view = enter(tx, computer, chain, door, query.read);
              return query.keys.map((send) =>
                Result.getOrElse(
                  Result.try(() => find(tx, view, computer, chain, query.read, executable, send)),
                  () => waiting(send),
                ),
              );
            },
            catch: unavailable,
          }),
        )
        .pipe(Effect.mapError(unavailable), Effect.flatMap(Effect.fromResult));
      const first = yield* lookup;
      const proven = yield* Effect.forEach(first, ({ record }) =>
        record ? Effect.isSuccess(verify(record)) : Effect.succeed(true),
      );
      const last = yield* lookup;
      return last.map(({ report }, index) =>
        proven[index] && Equal.equals(report, first[index]!.report)
          ? report
          : waiting(report.send).report,
      );
    },
    Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
  );
}

const edgeOf = Schema.decodeUnknownOption(Input.cases.edge);
const removalOf = Schema.decodeUnknownOption(Input.cases.disconnect);
/** Whether the room has something to tell the sender of this line alone, once it answers. */
const answers = ({ message, shared }: Request) => {
  if (shared && (Option.isSome(edgeOf(message)) || Option.isSome(removalOf(message)))) return true;
  const start = shared && Option.getOrUndefined(flowStart(message));
  const name = start && start.start.program.source.registration;
  return !!start && start.selections.some((s) => s.registration === name && "choice" in s);
};

/** One prompt's script starts and connections, kept by their original sends until the writer has their lines. */
export function promptStarts() {
  type Item = { send: Send; read: Read; reader: ReadStarts<SendDoor> };
  const outstanding = new Map<string, Item>();
  // The editor can close before its writer takes the last refresh. Read these once more then.
  const handed = new Map<string, Item>();
  return {
    remember: (reader: ReadStarts<SendDoor> | undefined, send: Send, request: Request) => {
      const key = keyOf(send);
      if (reader && answers(request) && !handed.has(key))
        outstanding.set(key, { send, read: request.room, reader });
    },
    shown: (starts: readonly Started[]) => {
      for (const { send } of starts) {
        const key = keyOf(send);
        const item = outstanding.get(key);
        if (item) handed.set(key, item);
        outstanding.delete(key);
      }
    },
    read: Effect.fnUntraced(function* (pin: Read, closing: boolean) {
      let items = [...outstanding.values(), ...(closing ? handed.values() : [])].filter(
        ({ read }) => read.room === pin.room && read.project === pin.project,
      );
      const started: Started[] = [];
      while (items[0]) {
        const { read, reader } = items[0];
        const same = (item: Item) => item.reader === reader && Equal.equals(item.read, read);
        const keys = items.filter(same).map(({ send }) => send);
        items = items.filter((item) => !same(item));
        // A failed read shows nothing and keeps its sends for the next refresh.
        const reports = yield* reader(read, keys).pipe(
          Effect.catchTag("SendFailed", () => Effect.succeed([])),
        );
        for (const report of reports) {
          if (report._tag === "quiet") outstanding.delete(keyOf(report.send));
          if (report._tag === "started" || report._tag === "connection") started.push(report);
        }
      }
      return started;
    }),
  };
}

export function startRow(pin: Read, starter: string, report: Started): Row {
  const { send, at } = report;
  const row = {
    project: pin.project,
    room: pin.room,
    id: "start:" + JSON.stringify([pin.project, pin.room, keyOf(send)]),
    at,
  };
  if (report._tag === "connection")
    return { ...row, _tag: "refusal", reader: JSON.stringify(pin.readers), text: report.text };
  const { id, name, worstCase } = report;
  const total =
    worstCase._tag === "unknown"
      ? "unknown"
      : worstCase.rounds + " automatic round" + (worstCase.rounds === 1 ? "" : "s");
  return {
    ...row,
    _tag: "notice",
    senders: [{ id, name, starter }],
    text: "worst case " + total,
  };
}
