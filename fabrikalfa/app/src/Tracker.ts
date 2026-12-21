import { drop, DropCriterion } from "@kalfa/fabrika/tickets/drop_criterion";
import { contents, file, FileTicket } from "@kalfa/fabrika/tickets/file_ticket";
import { type brief, read, ReadTicket } from "@kalfa/fabrika/tickets/read_ticket";
import { record, RecordEvidence } from "@kalfa/fabrika/tickets/record_evidence";
import { reopen, ReopenCriterion } from "@kalfa/fabrika/tickets/reopen_criterion";
import { Sender } from "@kalfa/identity";
import {
  Entry,
  Ledger,
  type LedgerAdmission,
  Position,
  Revision,
  type Transaction,
} from "@kalfa/ledger";
import { SendDoor, type TreeRefused } from "@kalfa/os";
import { Array, Context, Effect, Equal, Option, Redacted, Result, Schema } from "effect";

import { edits } from "./Criteria.ts";
import {
  type Checked,
  decide,
  historyOf,
  idOf,
  Mutation,
  Scope,
  stream,
  strict,
  TicketFailure,
  unavailable,
} from "./TicketHistory.ts";

export class TicketAdmission extends Context.Service<
  TicketAdmission,
  LedgerAdmission.LedgerAdmission
>()("@kampus/fabrikalfa/TicketAdmission") {}

const Evidence = record.input.fields.evidence;

/** Reads a result independently verified for this line and its wording. */
export class EvidenceSource extends Context.Service<
  EvidenceSource,
  (
    view: Pick<Transaction, "head" | "read">,
    project: Checked["project"],
    line: (typeof brief.Type.criteria)[number],
    ref: Pick<typeof Evidence.Type, "source" | "reference">,
  ) => Result.Result<
    { readonly evidence: typeof Evidence.Type; readonly words: string } | undefined,
    TicketFailure
  >
>()("@kampus/fabrikalfa/EvidenceSource") {}

const Binding = Schema.Struct({ ...Scope.fields, senders: Schema.NonEmptyArray(Sender) });
const Edit = Schema.TaggedUnion(edits);
const Recording = Schema.TaggedStruct("record_evidence", {
  ...Binding.fields,
  args: record.input.fields.args,
  evidence: Evidence,
});
const Activation = Schema.TaggedUnion({
  drop_criterion: { ...Binding.fields, args: drop.input.fields.args },
  reopen_criterion: { ...Binding.fields, args: reopen.input.fields.args },
  file_ticket: { ...Binding.fields, args: file.input.fields.args },
  read_ticket: { ...Binding.fields, args: read.input.fields.args },
});
const invalid = (cause: unknown) =>
  new TicketFailure({ reason: "invalid", cause: Redacted.make(cause) });
const denied = (cause?: unknown) =>
  new TicketFailure({ reason: "denied", cause: Redacted.make(cause) });
const accessFailure = (cause: TreeRefused) =>
  cause.reason === "unavailable" ? unavailable(cause) : denied(cause);
const failed = ({ reason }: TicketFailure) => ({ _tag: "failed", reason }) as const;
const reject = (why: string) => ({ _tag: "rejected", why }) as const;

function history(tx: Transaction, bound: typeof Binding.Type) {
  const name = stream(bound.project);
  const head = tx.head(name);
  const entries: Entry[] = [];
  let after = Revision.make(0);
  let position = Position.make(0);
  for (;;) {
    const page = tx.read(name, after);
    for (const row of page.entries) {
      if (
        !Schema.is(Entry)(row) ||
        row.stream !== name ||
        row.revision !== after + 1 ||
        row.position <= position
      )
        return Result.fail(unavailable());
      entries.push(row);
      after = row.revision;
      position = row.position;
    }
    if (Option.isNone(page.next)) break;
    if (!page.entries.length || page.next.value !== after || after >= head.revision)
      return Result.fail(unavailable());
  }
  if (head.revision !== after || head.position !== position) return Result.fail(unavailable());
  return historyOf(bound.project, bound.computer, entries);
}

const authenticate = (tx: Transaction, door: SendDoor["Service"], binding: typeof Binding.Type) =>
  Result.gen(function* () {
    const who = yield* Result.mapError(door({ read: tx.read, head: tx.head }), accessFailure);
    if (
      who.project !== binding.project ||
      who.computer !== binding.computer ||
      !Equal.equals(who.senders, binding.senders)
    )
      return yield* Result.fail(denied());
    yield* Result.mapError(who.gate.check(binding.room, "use"), accessFailure);
    const senders = Array.map(who.senders, (sender): Checked["senders"][number] =>
      Sender.guards.agent(sender)
        ? { _tag: "agent", id: sender.id, owner: sender.actsFor }
        : { _tag: "human", id: sender.actsFor },
    );
    const checked: Checked = { ...binding, senders };
    const allow = (action: "read" | "write", room?: string) =>
      Result.gen(function* () {
        yield* Result.mapError(who.gate.check(binding.room, action), accessFailure);
        if (room && room !== binding.room)
          yield* Result.mapError(who.gate.check(room, action), accessFailure);
      });
    return { checked, allow };
  });

const session = Effect.gen(function* () {
  const ledger = yield* Ledger;
  const door = yield* SendDoor;
  return <A>(
    bound: typeof Binding.Type,
    step: (
      tx: Transaction,
      who: Result.Result.Success<ReturnType<typeof authenticate>>,
    ) => Result.Result<A, TicketFailure>,
  ) =>
    ledger
      .transaction((tx) => Result.flatMap(authenticate(tx, door, bound), (who) => step(tx, who)))
      .pipe(
        Effect.mapError(unavailable),
        Effect.flatMap(Effect.fromResult),
        Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
      );
});

/** One installation owns its admission and the local, synchronous write path together. */
export function tracker() {
  let authorized: LedgerAdmission.Incoming | undefined;
  const admission = TicketAdmission.of({
    admit: (entry) => {
      if (!entry.stream.startsWith("tracker/")) return Result.void;
      if (!Equal.equals(authorized, entry)) return Result.fail("No checked ticket change");
      authorized = undefined;
      return Result.void;
    },
  });

  const change = (
    run: Effect.Success<typeof session>,
    bound: typeof Binding.Type,
    mutation: typeof Mutation.Type,
    source?: EvidenceSource["Service"],
  ) =>
    run(bound, (tx, { checked, allow }) =>
      Result.gen(function* () {
        const state = yield* history(tx, bound);
        const id = idOf(bound.request);
        const saved = state.receipts.get(id);
        if (saved) {
          yield* allow("read", state.tickets.get(saved.ticket)?.room);
          if (
            !Equal.equals(saved.senders, checked.senders) ||
            saved.room !== checked.room ||
            saved.recipient !== checked.recipient
          )
            return yield* Result.fail(denied());
          if (
            !Equal.equals(saved.request, bound.request) ||
            !Equal.equals(saved.mutation, mutation)
          )
            return reject("Request changed");
          return saved.result;
        }
        const current = Mutation.guards.file(mutation)
          ? undefined
          : state.tickets.get(mutation.ticket);
        yield* allow("write", current?.room);
        if (Mutation.guards.drop(mutation) && Sender.guards.agent(bound.senders[0]))
          return yield* Result.fail(denied());
        const next = decide(state, checked, mutation);
        if (!next) return reject("Ticket or criterion changed");
        if (Mutation.guards.meet(mutation)) {
          const line = current?.brief.criteria.find(({ id }) => id === mutation.criterion);
          if (!line || !source) return yield* Result.fail(unavailable());
          const { evidence } = mutation;
          const verified = yield* Result.mapError(
            source({ read: tx.read, head: tx.head }, checked.project, line, {
              source: evidence.source,
              reference: evidence.reference,
            }),
            unavailable,
          );
          if (
            !verified ||
            verified.words !== line.words ||
            !Equal.equals(verified.evidence, evidence)
          )
            return reject("Evidence does not fit this criterion");
        }
        const name = stream(bound.project);
        const entry = { type: mutation._tag, body: next.saved, metadata: {} };
        authorized = { stream: name, id, ...entry };
        try {
          yield* Result.mapError(tx.append(name, id, entry), unavailable);
          // Roll back if the Ledger was opened without this installation's admission.
          if (authorized) throw unavailable();
        } finally {
          authorized = undefined;
        }
        return next.saved.result;
      }),
    );

  const recordPlan = Effect.fn("Tracker.recordPlan")(function* (
    origin: typeof Binding.Type,
    value: Omit<typeof Mutation.cases.recordPlan.Type, "_tag">,
  ) {
    const bound = yield* Schema.decodeUnknownEffect(
      Binding,
      strict,
    )(origin).pipe(Effect.mapError(invalid));
    const mutation = yield* Schema.decodeUnknownEffect(
      Mutation.cases.recordPlan,
      strict,
    )({ ...value, _tag: "recordPlan" }).pipe(Effect.mapError(invalid));
    return yield* change(yield* session, bound, mutation);
  });

  const editCriterion = Effect.fn("Tracker.editCriterion")(function* (
    origin: typeof Binding.Type,
    value: typeof Edit.Type,
  ) {
    const bound = yield* Schema.decodeUnknownEffect(
      Binding,
      strict,
    )(origin).pipe(Effect.mapError(invalid));
    const mutation = yield* Schema.decodeUnknownEffect(
      Edit,
      strict,
    )(value).pipe(Effect.mapError(invalid));
    return yield* change(yield* session, bound, mutation);
  });

  function delivery(bound: typeof Binding.Type, operation: string) {
    const { senders, ...scope } = bound;
    return {
      id: idOf(scope.request),
      metadata: { identity: { _tag: "stamped", senders }, tickets: { ...scope, operation } },
    };
  }

  /** Bind the admitted record input to the original arguments of its recipient. */
  const bindEvidence = Effect.fn("Tracker.bindEvidence")(function* (origin: typeof Recording.Type) {
    const { _tag, args, evidence, ...bound } = yield* Schema.decodeUnknownEffect(
      Recording,
      strict,
    )(origin).pipe(Effect.mapError(invalid));
    const run = yield* session;
    const source = yield* EvidenceSource;
    const expected = { ...delivery(bound, _tag), args, evidence };
    return RecordEvidence.of({
      contract: record,
      call: (input) => {
        if (!Equal.equals(expected, input)) return Effect.succeed(failed(denied()));
        return change(run, bound, { _tag: "meet", ...args, evidence }, source).pipe(
          Effect.map((answer) =>
            Schema.is(record.answer)(answer) ? answer : failed(unavailable()),
          ),
          Effect.catchTag("TicketFailure", (error) => Effect.succeed(failed(error))),
        );
      },
    });
  });

  /** Called only by the host with the admitted start, never with a command's own authority. */
  const bind = Effect.fn("Tracker.bind")(function* (origin: typeof Activation.Type) {
    const activation = yield* Schema.decodeUnknownEffect(
      Activation,
      strict,
    )(origin).pipe(Effect.mapError(invalid));
    const { _tag: operation, args, ...bound } = activation;
    const run = yield* session;
    const expected = { ...delivery(bound, operation), args };
    const dropping = DropCriterion.of({
      contract: drop,
      call: (input) => {
        if (!Activation.guards.drop_criterion(activation) || !Equal.equals(expected, input))
          return Effect.succeed(failed(denied()));
        return change(run, bound, { _tag: "drop", ...activation.args }).pipe(
          Effect.map((answer) => (Schema.is(drop.answer)(answer) ? answer : failed(unavailable()))),
          Effect.catchTag("TicketFailure", (error) => Effect.succeed(failed(error))),
        );
      },
    });
    const reopening = ReopenCriterion.of({
      contract: reopen,
      call: (input) => {
        if (!Activation.guards.reopen_criterion(activation) || !Equal.equals(expected, input))
          return Effect.succeed(failed(denied()));
        return change(run, bound, { _tag: "reopen", ...activation.args }).pipe(
          Effect.map((answer) =>
            Schema.is(reopen.answer)(answer) ? answer : failed(unavailable()),
          ),
          Effect.catchTag("TicketFailure", (error) => Effect.succeed(failed(error))),
        );
      },
    });
    const filing = FileTicket.of({
      contract: file,
      call: (input) => {
        if (!Activation.guards.file_ticket(activation) || !Equal.equals(expected, input))
          return Effect.succeed(failed(denied()));
        return Schema.decodeUnknownEffect(
          contents,
          strict,
        )(activation.args).pipe(
          Effect.mapError(invalid),
          Effect.flatMap((value) =>
            change(run, bound, { _tag: "file", expected: 0, contents: value }),
          ),
          Effect.map((answer) => (Schema.is(file.answer)(answer) ? answer : failed(unavailable()))),
          Effect.catchTag("TicketFailure", (error) => Effect.succeed(failed(error))),
        );
      },
    });
    const reading = ReadTicket.of({
      contract: read,
      call: (input) => {
        if (!Activation.guards.read_ticket(activation) || !Equal.equals(expected, input))
          return Effect.succeed(failed(denied()));
        const ticket = activation.args.ticket;
        return run(bound, (tx, { allow }) =>
          Result.gen(function* () {
            const state = yield* history(tx, bound);
            const found = state.tickets.get(ticket);
            yield* allow("read", found?.room);
            return found
              ? ({ _tag: "found", brief: found.brief } as const)
              : ({ _tag: "missing", why: "No local ticket" } as const);
          }),
        ).pipe(Effect.catchTag("TicketFailure", (error) => Effect.succeed(failed(error))));
      },
    });
    return { filing, reading, dropping, reopening };
  });
  return { admission, bind, bindEvidence, recordPlan, editCriterion };
}
