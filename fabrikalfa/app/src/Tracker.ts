import { contents, file, FileTicket } from "@kalfa/fabrika/tickets/file_ticket";
import { read, ReadTicket } from "@kalfa/fabrika/tickets/read_ticket";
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

const Binding = Schema.Struct({ ...Scope.fields, senders: Schema.NonEmptyArray(Sender) });
const Activation = Schema.TaggedUnion({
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
        const room = Mutation.guards.recordPlan(mutation)
          ? state.tickets.get(mutation.ticket)?.room
          : undefined;
        yield* allow("write", room);
        const next = decide(state, checked, mutation);
        if (!next) return reject("Ticket revision changed");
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

  /** Called only by the host with the admitted start, never with a command's own authority. */
  const bind = Effect.fn("Tracker.bind")(function* (origin: typeof Activation.Type) {
    const activation = yield* Schema.decodeUnknownEffect(
      Activation,
      strict,
    )(origin).pipe(Effect.mapError(invalid));
    const { _tag: operation, args, ...bound } = activation;
    const run = yield* session;
    const { senders, ...scope } = bound;
    const expected = {
      args,
      id: idOf(scope.request),
      metadata: { identity: { _tag: "stamped", senders }, tickets: { ...scope, operation } },
    };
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
    return { filing, reading };
  });
  return { admission, bind, recordPlan };
}
