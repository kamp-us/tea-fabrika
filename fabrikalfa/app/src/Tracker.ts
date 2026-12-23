import { field, assign, AssignTicket } from "@kalfa/fabrika/tickets/assign_ticket";
import { drop, DropCriterion } from "@kalfa/fabrika/tickets/drop_criterion";
import { contents, file, FileTicket } from "@kalfa/fabrika/tickets/file_ticket";
import { Person, brief, read, ReadTicket } from "@kalfa/fabrika/tickets/read_ticket";
import { record, RecordEvidence } from "@kalfa/fabrika/tickets/record_evidence";
import { reopen, ReopenCriterion } from "@kalfa/fabrika/tickets/reopen_criterion";
import { unassign, UnassignTicket } from "@kalfa/fabrika/tickets/unassign_ticket";
import { verify, VerifyLanding } from "@kalfa/fabrika/tickets/verify_landing";
import { check, CheckPlan } from "@kalfa/fabrika/work/check_plan";
import { reserve, Reserve } from "@kalfa/fabrika/work/reserve";
import { Sender } from "@kalfa/identity";
import { Ledger, type LedgerAdmission, type Transaction } from "@kalfa/ledger";
import { roomStarter, SendDoor, type TreeRefused } from "@kalfa/os";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Array, Context, Effect, Equal, Redacted, Result, Schema } from "effect";

import { edits } from "./Criteria.ts";
import { planRows, planTurns, prefix as planPrefix, rowsFor, type Turned } from "./PlanRows.ts";
import { comparePlan, PlanSource, sameBrief } from "./Plans.ts";
import { ownerOf, reservations, writable } from "./Reservations.ts";
import { prefix as reviewPrefix, reviewRows } from "./ReviewRows.ts";
import { prefix as sessionPrefix, sessionFiles } from "./SessionFiles.ts";
import {
  type Checked,
  decide,
  history,
  type History,
  Job,
  ticketOf,
  idOf,
  Mutation,
  type Brief,
  type Saved,
  Scope,
  stream,
  strict,
  TicketFailure,
  unavailable,
} from "./TicketHistory.ts";
import { ticketSync } from "./TicketSync.ts";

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

type Verdict = Exclude<typeof verify.answer.Type, { readonly _tag: "unavailable" }>;
/** Says whether a commit is the verified merge of a ticket's own work, for one opening of one of its criteria. */
export class MergeCheck extends Context.Service<
  MergeCheck,
  (
    view: Pick<Transaction, "head" | "read">,
    project: Checked["project"],
    at: {
      readonly ticket: number;
      /** The criterion as it stands now. */
      readonly line: (typeof brief.Type.criteria)[number];
      /** The opening the caller asks about. */
      readonly opening: number;
      readonly commit: string;
    },
  ) => Result.Result<Verdict, TicketFailure>
>()("@kampus/fabrikalfa/MergeCheck") {}

const Binding = Schema.Struct({ ...Scope.fields, senders: Schema.NonEmptyArray(Sender) });
const Checking = Schema.TaggedStruct("check_plan", { ...Binding.fields, brief });
const Edit = Schema.TaggedUnion(edits);
const Recording = Schema.TaggedStruct("record_evidence", {
  ...Binding.fields,
  args: record.input.fields.args,
  evidence: Evidence,
});
const Verifying = Schema.TaggedStruct("verify_landing", {
  ...Binding.fields,
  args: verify.input.fields.args,
  commit: verify.input.fields.commit,
});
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
const landingFailed = (why: string) =>
  ({ _tag: "landing", answer: { _tag: "failed", why } }) as const;

const contributor = (sender: Sender): Checked["senders"][number] =>
  Sender.guards.agent(sender)
    ? { _tag: "agent", id: sender.id, owner: sender.actsFor }
    : { _tag: "human", id: sender.actsFor };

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
    const senders = Array.map(who.senders, contributor);
    const checked: Checked = { ...binding, senders };
    const allow = (action: "read" | "write", room?: string) =>
      Result.gen(function* () {
        yield* Result.mapError(who.gate.check(binding.room, action), accessFailure);
        if (room && room !== binding.room) {
          yield* Result.mapError(who.gate.check(room, "use"), accessFailure);
          yield* Result.mapError(who.gate.check(room, action), accessFailure);
        }
      });
    /**
     * The ticket as this asker may see it. One in a room they may not use and read is not there for them, so no caller can tell it from a
     * ticket that is missing. The same room checks run both times.
     */
    const seen = ({ tickets }: Pick<History, "tickets">, ticket: number) =>
      Result.gen(function* () {
        const found = tickets.get(ticket);
        const room = found?.room ?? binding.room;
        const checks = (["use", "read"] as const).map((action) => who.gate.check(room, action));
        for (const check of checks)
          if (Result.isFailure(check)) {
            const failure = accessFailure(check.failure);
            if (failure.reason === "unavailable") return yield* Result.fail(failure);
            return undefined;
          }
        return found;
      });
    return { checked, allow, seen };
  });

const absent = "No local ticket";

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

/** The streams that only this installation may write. The slash ends a prefix, so none covers another. */
const guarded = [
  "tracker/",
  "tracker-sync/",
  "reservations/",
  planPrefix,
  reviewPrefix,
  sessionPrefix,
];

/** One installation owns its admission and the local, synchronous write path together. */
export function tracker() {
  let authorized: LedgerAdmission.Incoming | undefined;
  const admission = TicketAdmission.of({
    admit: (entry) => {
      if (!guarded.some((name) => entry.stream.startsWith(name))) return Result.void;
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
  const sync = ticketSync(append);
  const plans = planRows(append);
  const files = sessionFiles(append);

  const change = Effect.fnUntraced(function* (
    run: Effect.Success<typeof session>,
    bound: typeof Binding.Type,
    mutation: typeof Mutation.Type,
    source?: EvidenceSource["Service"],
  ) {
    const recipient = Mutation.isAnyOf(["assign", "unassign"])(mutation)
      ? yield* ProcessLedger.Recipient
      : undefined;
    const delivery = recipient ? yield* ProcessLedger.currentDelivery : undefined;
    return yield* run(bound, (tx, { checked, allow, seen }) =>
      Result.gen(function* () {
        const state = yield* history(tx, bound);
        // An `assign` also gives the ticket as it left it. The saved result holds only the numbers.
        const answer = ({ mutation, result }: Saved, brief: Brief | undefined) =>
          Mutation.guards.assign(mutation) && result._tag === "assigned" && brief
            ? { ...result, brief }
            : result;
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
          return answer(saved, state.revisions.get(saved.ticket)?.get(saved.revision));
        }
        const filing = Mutation.guards.file(mutation);
        // A new ticket goes to the job's own room. Any other change reads the ticket first.
        if (!filing) yield* allow("read");
        const current = filing ? undefined : yield* seen(state, ticketOf(state, mutation));
        yield* allow("write", current?.room);
        let starter: Checked["senders"][number] | undefined;
        if (Mutation.guards.if_empty(mutation)) {
          const owner = yield* ownerOf(tx, checked, mutation.job, mutation.brief);
          starter = contributor(
            yield* Result.mapError(
              roomStarter(tx, owner.room, { name: owner.name, id: mutation.job.id }),
              unavailable,
            ),
          );
          yield* writable(tx, checked, mutation.job.step);
        } else if (recipient && Mutation.isAnyOf(["assign", "unassign"])(mutation)) {
          if (!delivery || recipient !== checked.recipient) return yield* Result.fail(denied());
          yield* writable(tx, checked, delivery.name);
        }
        if (Mutation.guards.drop(mutation) && Sender.guards.agent(bound.senders[0]))
          return yield* Result.fail(denied());
        // Nothing is saved, so the same request works once the ticket is there for this asker.
        if (!filing && !current)
          return Mutation.guards.if_empty(mutation) ? landingFailed(absent) : reject(absent);
        const next = decide(state, checked, mutation, starter);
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
        yield* append(tx, {
          stream: stream(bound.project),
          id,
          type: mutation._tag,
          body: next.saved,
          metadata: {},
        });
        return answer(next.saved, next.ticket.brief);
      }),
    );
  });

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

  /**
   * Saves a planner's text as numbered parts and records it on its ticket, last. A repeat of the request that bought the turn finds what
   * is there, from this step or a later one. Once the ticket's words are not the ones the planner read, or a newer plan is recorded, it writes
   * nothing more. A plan's age is its first row, so before that row the caller has to know that its job still holds the ticket.
   */
  const savePlan = Effect.fn("Tracker.savePlan")(function* (
    origin: typeof Binding.Type,
    value: Turned,
    text: string,
    limit?: number,
  ) {
    const bound = yield* Schema.decodeUnknownEffect(
      Binding,
      strict,
    )(origin).pipe(Effect.mapError(invalid));
    const { ticket, revision, version, rows } = yield* Effect.fromResult(
      rowsFor(value, text, limit),
    ).pipe(Effect.mapError(invalid));
    const run = yield* session;
    /** One look at the ticket as this asker may see it. `may` is asked before each write. */
    const look = <A>(
      step: (
        tx: Transaction,
        may: () => Result.Result<ReturnType<typeof reject> | undefined, TicketFailure>,
        today: Brief,
        words: ReadonlyMap<number, Brief>,
      ) => Result.Result<A, TicketFailure>,
    ) =>
      run(bound, (tx, { allow, seen }) =>
        Result.gen(function* () {
          const state = yield* history(tx, bound);
          yield* allow("read");
          const found = yield* seen(state, ticket);
          const words = state.revisions.get(ticket);
          if (!found || !words) return reject(absent);
          const read = words.get(revision);
          const recorded = found.brief.plan?.version;
          const may = () =>
            Result.map(allow("write", found.room), () => {
              if (recorded && plans.isNewer(tx, bound.project, recorded, version))
                return reject("A newer plan is recorded");
              return read && sameBrief(read, found.brief)
                ? undefined
                : reject("Ticket or criterion changed");
            });
          return yield* step(tx, may, found.brief, words);
        }),
      );
    for (const row of rows) {
      const refused = yield* look((tx, may) => plans.add(tx, bound.project, row, may));
      if (refused) return refused === "changed" ? reject("Request changed") : refused;
    }
    for (let tried = 0; ;) {
      const next = yield* look((tx, may, today, words) =>
        Result.gen(function* () {
          for (const [at, { plan }] of words)
            if (plan?.version === version)
              return { _tag: "recorded", ticket, revision: at } as const;
          const refused = yield* may();
          if (refused) return refused;
          const plan = yield* plans.read(tx, bound.project, version);
          if (!plan) return yield* Result.fail(unavailable());
          return { _tag: "recordPlan", ticket, expected: today.revision, plan } as const;
        }),
      );
      if (next._tag !== "recordPlan") return next;
      const answer = yield* change(run, bound, next);
      // The ticket can move between the look and the write. Then look again.
      if (answer._tag !== "rejected" || next.expected === tried) return answer;
      tried = next.expected;
    }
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

  const bindPlan = Effect.fn("Tracker.bindPlan")(function* (origin: typeof Checking.Type) {
    const {
      _tag,
      brief: offered,
      ...bound
    } = yield* Schema.decodeUnknownEffect(Checking, strict)(origin).pipe(Effect.mapError(invalid));
    const run = yield* session;
    const source = yield* PlanSource;
    const expected = { ...delivery(bound, _tag), brief: offered };
    const refusal = { _tag: "wait", reason: "denied" } as const;
    return CheckPlan.of({
      contract: check,
      call: (input) => {
        if (!Equal.equals(expected, input)) return Effect.succeed(refusal);
        return run(bound, (tx, { allow }) =>
          Result.gen(function* () {
            const state = yield* history(tx, bound);
            const { ticket, revision } = offered;
            const found = state.tickets.get(ticket);
            yield* allow("read", found?.room);
            const revisions = state.revisions.get(ticket);
            if (!found || !revisions || !Equal.equals(revisions.get(revision), offered))
              return yield* Result.fail(denied());
            const subject = { project: bound.project, ticket, revision: found.brief.revision };
            const observation = yield* source({ read: tx.read, head: tx.head }, subject);
            return comparePlan(subject, found.brief, revisions, observation);
          }),
        ).pipe(
          Effect.catchTag("TicketFailure", (error) =>
            Effect.succeed(
              error.reason === "unavailable" ? ({ _tag: "unavailable" } as const) : refusal,
            ),
          ),
        );
      },
    });
  });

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

  /** Answers for one commit and one opening. It writes nothing, and `bindEvidence` works the same out again. */
  const bindLanding = Effect.fn("Tracker.bindLanding")(function* (origin: typeof Verifying.Type) {
    const { _tag, args, commit, ...bound } = yield* Schema.decodeUnknownEffect(
      Verifying,
      strict,
    )(origin).pipe(Effect.mapError(invalid));
    const run = yield* session;
    const merge = yield* MergeCheck;
    const expected = { ...delivery(bound, _tag), args, commit };
    // The same for no access and for no such ticket, so it does not tell one from the other.
    const refusal = reject(absent);
    return VerifyLanding.of({
      contract: verify,
      call: (input) => {
        if (!Equal.equals(expected, input)) return Effect.succeed(refusal);
        return run(bound, (tx, { allow, seen }) =>
          Result.gen(function* () {
            const { ticket, criterion, opening } = args;
            const state = yield* history(tx, bound);
            yield* allow("read");
            const found = yield* seen(state, ticket);
            if (!found) return refusal;
            const line = found.brief.criteria.find(({ id }) => id === criterion);
            if (!line) return reject("Ticket or criterion changed");
            return yield* merge({ read: tx.read, head: tx.head }, bound.project, {
              ticket,
              line,
              opening,
              commit,
            });
          }),
        ).pipe(
          Effect.catchTag("TicketFailure", (error) =>
            Effect.succeed(
              error.reason === "unavailable" ? ({ _tag: "unavailable" } as const) : refusal,
            ),
          ),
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
    const operation = activation._tag;
    const bound = Schema.decodeUnknownSync(Binding)(activation);
    const payload = Activation.guards.reserve(activation)
      ? { args: activation.args, brief: activation.brief }
      : "change" in activation
        ? { change: activation.change }
        : { args: activation.args };
    const run = yield* session;
    const expected = { ...delivery(bound, operation), ...payload };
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
        return run(bound, (tx, { allow, seen }) =>
          Result.gen(function* () {
            const state = yield* history(tx, bound);
            yield* allow("read");
            const found = yield* seen(state, ticket);
            return found
              ? ({ _tag: "found", brief: found.brief } as const)
              : ({ _tag: "missing", why: absent } as const);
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
        const refusal = failed(denied());
        if (!Activation.guards.assign_ticket(activation) || !Equal.equals(input, expected))
          return Effect.succeed(refusal);
        const { job, change: edit } = activation;
        if (landing !== !!job) return Effect.succeed(refusal);
        const mutation = Assignment.guards.if_empty(edit) ? { ...edit, job: job! } : edit;
        return change(run, bound, mutation).pipe(
          Effect.map((answer) => {
            // A changed request is told in the form of the input that made it.
            if (landing && answer._tag === "rejected") return landingFailed(answer.why);
            return Schema.is(assign.answer)(answer) &&
              assign.answer.guards.landing(answer) === landing
              ? answer
              : failed(unavailable());
          }),
          Effect.catchTag("TicketFailure", (error) =>
            Effect.succeed(error.reason === "unavailable" ? unknown : failed(error)),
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
    return { filing, reading, dropping, reopening, assigning, unassigning, reserving };
  });
  return {
    admission,
    bind,
    bindEvidence,
    bindLanding,
    bindPlan,
    recordPlan,
    savePlan,
    editCriterion,
    current,
    release,
    sync,
    files,
    turns: planTurns(append),
    reviews: reviewRows(append),
  };
}
