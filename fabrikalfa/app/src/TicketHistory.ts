import { contents } from "@kalfa/fabrika/tickets/file_ticket";
import { brief, plan } from "@kalfa/fabrika/tickets/read_ticket";
import { AgentId, HumanId, ProjectId } from "@kalfa/identity";
import { child, Entry, EntryId, EntryName } from "@kalfa/ledger";
import { TreeRefused } from "@kalfa/os";
import { ProgramVersion } from "@kalfa/os/version";
import { Process } from "@kalfa/program";
import { Equal, Redacted, Result, Schema } from "effect";

import { applyCriterion, changes, open, outcomes } from "./Criteria.ts";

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
const Checked = Schema.Struct({ ...Scope.fields, senders: Schema.NonEmptyArray(Contributor) });
export type Checked = typeof Checked.Type;
export const stream = (project: ProjectId) => "tracker/" + project;
export const idOf = ({ issuer, local }: Checked["request"]) => child(EntryName.make(issuer), local);
const Positive = Schema.Int.check(Schema.isGreaterThan(0));
export const Mutation = Schema.TaggedUnion({
  ...changes,
  file: { expected: Schema.Literal(0), contents: Schema.toType(contents) },
  recordPlan: { ticket: Positive, expected: Positive, plan },
});
type Mutation = typeof Mutation.Type;
const numbers = { ticket: Positive, revision: Positive };
const effect = { ...numbers, request: EntryId };
const Saved = Schema.Struct({
  ...Checked.fields,
  ...numbers,
  mutation: Mutation,
  result: Schema.TaggedUnion({ filed: numbers, recorded: numbers, ...outcomes }),
  pending: Schema.TaggedUnion({ create: effect, update: effect }),
});
type Saved = typeof Saved.Type;
const decode = Schema.decodeUnknownResult(Saved, strict);
type Brief = typeof brief.Type;
interface Ticket {
  readonly room: string;
  readonly brief: Brief;
}
interface History {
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

/** The obligation references these immutable contents by request, even after a later plan. */
export function decide(history: History, checked: Checked, mutation: Mutation) {
  const ticket = Mutation.guards.file(mutation) ? history.tickets.size + 1 : mutation.ticket;
  const current = history.tickets.get(ticket);
  const previous = current?.brief.revision ?? 0;
  if ("expected" in mutation && previous !== mutation.expected) return;
  const revision = previous + 1;
  const numbers = { ticket, revision };
  const effect = { ...numbers, request: idOf(checked.request) };
  const { project, request } = checked;
  const next = Mutation.matchOrElse(
    mutation,
    {
      file: ({ contents }) => ({
        brief: initial(ticket, contents),
        result: Saved.fields.result.cases.filed.make(numbers),
      }),
      recordPlan: ({ plan, expected }) => ({
        brief: {
          ...current!.brief,
          revision,
          plan: { ...plan, project, ticket, accepted: expected, request },
        },
        result: Saved.fields.result.cases.recorded.make(numbers),
      }),
    },
    (change) => current && applyCriterion(current.brief, checked, change),
  );
  if (!next) return;
  const saved: Saved = {
    ...checked,
    mutation,
    ...numbers,
    result: next.result,
    pending: Mutation.guards.file(mutation)
      ? Saved.fields.pending.cases.create.make(effect)
      : Saved.fields.pending.cases.update.make(effect),
  };
  return { saved, ticket: { room: current?.room ?? checked.room, brief: next.brief } };
}

/** Replay the same decision rule for every fact, checking its allocation, result and obligation. */
export function historyOf(
  project: ProjectId,
  computer: Checked["computer"],
  entries: readonly Entry[],
): Result.Result<History, TicketFailure> {
  const tickets = new Map<number, Ticket>();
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
    const decision = decide({ tickets, receipts }, checked, mutation);
    if (!decision || !Equal.equals(decision.saved, decoded.success))
      return Result.fail(unavailable());
    tickets.set(ticket, decision.ticket);
    receipts.set(row.id, decision.saved);
  }
  return Result.succeed({ tickets, receipts });
}
