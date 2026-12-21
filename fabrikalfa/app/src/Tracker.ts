import { field, assign, AssignTicket } from "@kalfa/fabrika/tickets/assign_ticket";
import { contents, file, FileTicket } from "@kalfa/fabrika/tickets/file_ticket";
import { Person, brief, read, ReadTicket } from "@kalfa/fabrika/tickets/read_ticket";
import { unassign, UnassignTicket } from "@kalfa/fabrika/tickets/unassign_ticket";
import { reserve, Reserve } from "@kalfa/fabrika/work/reserve";
import { Sender } from "@kalfa/identity";
import { Ledger, type LedgerAdmission, type Transaction } from "@kalfa/ledger";
import { SendDoor, type TreeRefused } from "@kalfa/os";
import { Array, Context, Effect, Equal, Redacted, Result, Schema } from "effect";

import { ownerOf, reservations } from "./Reservations.ts";
import {
  type Checked,
  decide,
  history,
  Job,
  ticketOf,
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
const Assignment = Schema.TaggedUnion({
  assign: { ...field, assignee: Person },
  if_empty: { brief },
});
const Activation = Schema.TaggedUnion({
  assign_ticket: {
    ...Binding.fields,
    change: Assignment,
    job: Schema.optionalKey(Job),
  },
  unassign_ticket: { ...Binding.fields, change: unassign.input.fields.change },
  reserve: {
    ...Binding.fields,
    args: reserve.input.fields.args,
    brief,
    job: Job,
  },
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
        if (room && room !== binding.room) {
          yield* Result.mapError(who.gate.check(room, "use"), accessFailure);
          yield* Result.mapError(who.gate.check(room, action), accessFailure);
        }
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
      if (!entry.stream.startsWith("tracker/") && !entry.stream.startsWith("reservations/"))
        return Result.void;
      if (!Equal.equals(authorized, entry)) return Result.fail("No checked ticket change");
      authorized = undefined;
      return Result.void;
    },
  });

  const append = (tx: Transaction, entry: LedgerAdmission.Incoming) => {
    authorized = entry;
    try {
      const saved = Result.mapError(
        tx.append(entry.stream, entry.id, {
          body: entry.body,
          type: entry.type,
          metadata: entry.metadata,
        }),
        unavailable,
      );
      if (Result.isFailure(saved)) return Result.fail(saved.failure);
      // Roll back if the Ledger was opened without this installation's admission.
      if (authorized) throw unavailable();
      return Result.void;
    } finally {
      authorized = undefined;
    }
  };
  const { current, release, take } = reservations(append);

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
            saved.writer !== checked.writer ||
            saved.sentAt !== checked.sentAt ||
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
        const room = state.tickets.get(ticketOf(state, mutation))?.room;
        if (Mutation.isAnyOf(["assign", "unassign", "if_empty"])(mutation))
          yield* allow("read", room);
        if (Mutation.guards.if_empty(mutation))
          yield* ownerOf(tx, checked, mutation.job, mutation.brief);
        yield* allow("write", room);
        const next = decide(state, checked, mutation);
        if (!next) return reject("Ticket revision changed");
        yield* append(tx, {
          stream: stream(bound.project),
          id,
          type: mutation._tag,
          body: next.saved,
          metadata: {},
        });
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
    const operation = activation._tag;
    const bound = Schema.decodeUnknownSync(Binding)(activation);
    const payload = Activation.guards.reserve(activation)
      ? { args: activation.args, brief: activation.brief }
      : "change" in activation
        ? { change: activation.change }
        : { args: activation.args };
    const run = yield* session;
    const { senders, ...scope } = bound;
    const expected = {
      ...payload,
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
    const unknown = { _tag: "unavailable" } as const;
    const refused = { _tag: "failed", why: "Request refused" } as const;
    const assigning = AssignTicket.of({
      contract: assign,
      call: (input) => {
        const landing = assign.input.fields.change.guards.if_empty(input.change);
        const refusal = landing
          ? ({ _tag: "landing", answer: refused } as const)
          : reject("Request refused");
        if (!Activation.guards.assign_ticket(activation) || !Equal.equals(input, expected))
          return Effect.succeed(refusal);
        const { job, change: edit } = activation;
        if (landing !== !!job) return Effect.succeed(refusal);
        const mutation = Assignment.guards.if_empty(edit) ? { ...edit, job: job! } : edit;
        return change(run, bound, mutation).pipe(
          Effect.map((answer) =>
            Schema.is(assign.answer)(answer) && assign.answer.guards.landing(answer) === landing
              ? answer
              : refusal,
          ),
          Effect.catchTag("TicketFailure", (error) =>
            Effect.succeed(error.reason === "unavailable" ? unknown : refusal),
          ),
        );
      },
    });
    const unassigning = UnassignTicket.of({
      contract: unassign,
      call: (input) => {
        const refusal = reject("Request refused");
        if (!Activation.guards.unassign_ticket(activation) || !Equal.equals(input, expected))
          return Effect.succeed(refusal);
        return change(run, bound, activation.change).pipe(
          Effect.map((answer) => (Schema.is(unassign.answer)(answer) ? answer : refusal)),
          Effect.catchTag("TicketFailure", (error) =>
            Effect.succeed(error.reason === "unavailable" ? unknown : refusal),
          ),
        );
      },
    });
    const reserving = Reserve.of({
      contract: reserve,
      call: (input) => {
        if (!Activation.guards.reserve(activation) || !Equal.equals(input, expected))
          return Effect.succeed(refused);
        return run(bound, (tx, { checked, allow }) =>
          take(
            tx,
            {
              origin: checked,
              job: activation.job,
              brief: activation.brief,
              work: activation.args.work,
            },
            allow,
          ),
        ).pipe(
          Effect.catchTag("TicketFailure", (error) =>
            Effect.succeed(error.reason === "unavailable" ? unknown : refused),
          ),
        );
      },
    });
    return { filing, reading, assigning, unassigning, reserving };
  });
  return { admission, bind, recordPlan, current, release };
}
