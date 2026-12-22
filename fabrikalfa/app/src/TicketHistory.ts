import { field, numbers } from "@kalfa/fabrika/tickets/assign_ticket";
import { contents } from "@kalfa/fabrika/tickets/file_ticket";
import { brief, plan, Person, Positive } from "@kalfa/fabrika/tickets/read_ticket";
import { AgentId, HumanId, ProjectId } from "@kalfa/identity";
import {
  child,
  Entry,
  EntryId,
  EntryName,
  Position,
  Revision,
  type Transaction,
} from "@kalfa/ledger";
import { TreeRefused } from "@kalfa/os";
import { ProgramVersion } from "@kalfa/os/version";
import { Process } from "@kalfa/program";
import { Equal, Option, Redacted, Result, Schema } from "effect";

import { applyCriterion, changes, open, outcomes, statusOf } from "./Criteria.ts";

export const strict = { onExcessProperty: "error" } as const;
export class TicketFailure extends Schema.TaggedError<TicketFailure>()("TicketFailure", {
  reason: Schema.Literals(["unavailable", "invalid", "denied"]),
  cause: TreeRefused.fields.cause,
}) {}
export const unavailable = (cause?: unknown) =>
  new TicketFailure({ reason: "unavailable", cause: Redacted.make(cause) });
export const Scope = Schema.Struct({
  project: ProjectId,
  computer: Process.Place,
  room: Schema.NonEmptyString,
  recipient: Process.Id,
  writer: ProgramVersion,
  sentAt: Schema.Int,
  request: Schema.Struct({ issuer: Process.Id, local: EntryId }),
});
const Contributor = Schema.TaggedUnion({
  human: { id: HumanId },
  agent: { id: AgentId, owner: HumanId },
});
export const Checked = Schema.Struct({
  ...Scope.fields,
  senders: Schema.NonEmptyArray(Contributor),
});
export type Checked = typeof Checked.Type;
export const stream = (project: ProjectId) => "tracker/" + project;
export const idOf = ({ issuer, local }: Checked["request"]) => child(EntryName.make(issuer), local);
export const Job = Schema.Struct({
  id: Process.Id,
  step: Process.Name,
  project: ProjectId,
  ticket: Positive,
  revision: Positive,
});
export const Mutation = Schema.TaggedUnion({
  assign: { ...field, assignee: Person },
  unassign: field,
  if_empty: { brief, job: Job },
  ...changes,
  file: { expected: Schema.Literal(0), contents: Schema.toType(contents) },
  recordPlan: { ticket: Positive, expected: Positive, plan },
});
type Mutation = typeof Mutation.Type;

const effect = { ...numbers, request: EntryId };
const Landing = Schema.TaggedUnion({
  assigned: { brief },
  kept: { brief },
  failed: { why: Schema.NonEmptyString },
});
const Saved = Schema.Struct({
  ...Checked.fields,
  ticket: Positive,
  revision: Schema.Natural,
  starter: Schema.optionalKey(Contributor),
  mutation: Mutation,
  result: Schema.TaggedUnion({
    ...outcomes,
    filed: numbers,
    recorded: numbers,
    assigned: { ...numbers, assignee: Person },
    unassigned: numbers,
    changed: numbers,
    rejected: { why: Schema.NonEmptyString },
    landing: { answer: Landing },
  }),
  pending: Schema.optionalKey(Schema.TaggedUnion({ create: effect, update: effect })),
});
type Saved = typeof Saved.Type;
const decode = Schema.decodeUnknownResult(Saved, strict);
type Brief = typeof brief.Type;
interface Ticket {
  readonly room: string;
  readonly brief: Brief;
}
interface History {
  readonly revisions: ReadonlyMap<number, ReadonlyMap<number, Brief>>;
  readonly tickets: ReadonlyMap<number, Ticket>;
  readonly receipts: ReadonlyMap<EntryId, Saved>;
}

function initial(ticket: number, value: typeof contents.Type): Brief {
  return {
    ticket,
    revision: 1,
    title: value.title,
    titleVersion: 1,
    body: value.body,
    bodyVersion: 1,
    status: "triage",
    assignmentVersion: 1,
    links: [],
    criteria: value.criteria.map((words, index) => open(index + 1, words)),
  };
}

export function ticketOf(history: History, mutation: Mutation) {
  if (Mutation.guards.file(mutation)) return history.tickets.size + 1;
  return Mutation.guards.if_empty(mutation) ? mutation.brief.ticket : mutation.ticket;
}

function assignment(
  current: Brief,
  starter: typeof Contributor.Type | undefined,
  mutation: Extract<Mutation, { _tag: "assign" | "unassign" | "if_empty" }>,
): { brief: Brief; result: Saved["result"] } {
  const { ticket, revision, assignee, assignmentVersion } = current;
  const expected = Mutation.guards.if_empty(mutation) ? mutation.brief : mutation.expected;
  const same =
    expected.assignmentVersion === assignmentVersion && Equal.equals(expected.assignee, assignee);
  const landing = (answer: typeof Landing.Type) => ({ _tag: "landing", answer }) as const;
  if (Mutation.guards.if_empty(mutation)) {
    if (assignee) return { brief: current, result: landing({ _tag: "kept", brief: current }) };
    if (!same)
      return { brief: current, result: landing({ _tag: "failed", why: "Assignment changed" }) };
  } else if (!same) return { brief: current, result: { _tag: "changed", ticket, revision } };
  const next = Mutation.guards.if_empty(mutation)
    ? starter!
    : Mutation.guards.assign(mutation)
      ? mutation.assignee
      : undefined;
  const { assignee: _previous, ...rest } = current;
  const brief: Brief = Equal.equals(next, assignee)
    ? current
    : {
        ...rest,
        revision: revision + 1,
        assignmentVersion: assignmentVersion + 1,
        status: statusOf(current.criteria, next),
        ...(next ? { assignee: next } : {}),
      };
  const numbers = { ticket, revision: brief.revision };
  const result: Saved["result"] = Mutation.guards.if_empty(mutation)
    ? landing({ _tag: "assigned", brief })
    : next
      ? { _tag: "assigned", ...numbers, assignee: next }
      : { _tag: "unassigned", ...numbers };
  return { brief, result };
}

/** Recompute both the saved reply and the work still owed, including decisions without an edit. */
export function decide(
  history: History,
  checked: Checked,
  mutation: Mutation,
  starter?: typeof Contributor.Type,
) {
  if (Mutation.guards.if_empty(mutation) !== !!starter) return;
  const ticket = ticketOf(history, mutation);
  const current = history.tickets.get(ticket);
  const previous = current?.brief.revision ?? 0;
  const numbers = { ticket, revision: previous + 1 };
  const { project, request } = checked;
  let next: { brief: Brief; result: Saved["result"] };
  if (Mutation.guards.file(mutation)) {
    next = { brief: initial(ticket, mutation.contents), result: { _tag: "filed", ...numbers } };
  } else {
    if (!current) {
      if (!Mutation.isAnyOf(["assign", "unassign", "if_empty"])(mutation)) return;
      const why = "No local ticket";
      const saved: Saved = {
        ...checked,
        ...(starter ? { starter } : {}),
        ticket,
        mutation,
        revision: 0,
        result: Mutation.guards.if_empty(mutation)
          ? { _tag: "landing", answer: { _tag: "failed", why } }
          : { _tag: "rejected", why },
      };
      return { saved, ticket: undefined };
    }
    if (Mutation.guards.recordPlan(mutation)) {
      if (previous !== mutation.expected) return;
      next = {
        brief: {
          ...current.brief,
          ...numbers,
          plan: { ...mutation.plan, project, ticket, accepted: previous, request },
        },
        result: { _tag: "recorded", ...numbers },
      };
    } else if (Mutation.isAnyOf(["assign", "unassign", "if_empty"])(mutation)) {
      if (
        Mutation.guards.if_empty(mutation) &&
        !Equal.equals(history.revisions.get(ticket)?.get(mutation.brief.revision), mutation.brief)
      )
        next = {
          brief: current.brief,
          result: { _tag: "landing", answer: { _tag: "failed", why: "Invalid ticket brief" } },
        };
      else next = assignment(current.brief, starter, mutation);
    } else {
      if (Mutation.guards.add(mutation) && previous !== mutation.expected) return;
      const edited = applyCriterion(current.brief, checked, mutation);
      if (!edited) return;
      next = edited;
    }
  }
  const revision = next.brief.revision;
  const pending = {
    _tag: current ? "update" : "create",
    ...numbers,
    request: idOf(request),
  } as const;
  const saved: Saved = {
    ...checked,
    ...(starter ? { starter } : {}),
    mutation,
    ticket,
    revision,
    result: next.result,
    ...(revision === previous ? {} : { pending }),
  };
  return { saved, ticket: { room: current?.room ?? checked.room, brief: next.brief } };
}

/** Replay the same decision rule for every fact, checking its allocation, result and obligation. */
function historyOf(
  project: ProjectId,
  computer: Checked["computer"],
  entries: readonly Entry[],
): Result.Result<History, TicketFailure> {
  const tickets = new Map<number, Ticket>();
  const revisions = new Map<number, Map<number, Brief>>();
  const receipts = new Map<EntryId, Saved>();
  for (const row of entries) {
    const decoded = decode(row.body);
    if (Result.isFailure(decoded)) return Result.fail(unavailable(decoded.failure));
    const {
      mutation,
      ticket,
      revision: _revision,
      result: _result,
      pending: _pending,
      starter,
      ...checked
    } = decoded.success;
    if (
      checked.project !== project ||
      checked.computer !== computer ||
      row.id !== idOf(checked.request) ||
      row.type !== mutation._tag ||
      receipts.has(row.id)
    )
      return Result.fail(unavailable());
    const decision = decide({ tickets, receipts, revisions }, checked, mutation, starter);
    if (!decision || !Equal.equals(decision.saved, decoded.success))
      return Result.fail(unavailable());
    receipts.set(row.id, decision.saved);
    if (!decision.ticket) continue;
    if (decision.saved.pending) {
      const prior = revisions.get(ticket) ?? new Map<number, Brief>();
      revisions.set(ticket, prior.set(decision.saved.revision, decision.ticket.brief));
    }
    tickets.set(ticket, decision.ticket);
  }
  return Result.succeed({ tickets, receipts, revisions });
}

export type View = Pick<Transaction, "head" | "read">;
export function entriesOf(tx: View, name: string) {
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
  return Result.succeed(entries);
}
export function history(tx: View, bound: Pick<Checked, "project" | "computer">) {
  return Result.flatMap(entriesOf(tx, stream(bound.project)), (entries) =>
    historyOf(bound.project, bound.computer, entries),
  );
}
