import type { brief } from "@kalfa/fabrika/tickets/read_ticket";
import { check } from "@kalfa/fabrika/work/check_plan";
import type { Transaction } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { Array, Context, Equal, Record, Result, Schema } from "effect";

import { Scope, strict, type TicketFailure } from "./TicketHistory.ts";

type Brief = typeof brief.Type;
type Answer = typeof check.answer.Type;
type Difference = (typeof check.answer.cases.stale.Type.differences)[number];
const Words = Program.NonBlankString;
const Positive = Program.PositiveInt;
const fields = {
  repository: Words,
  commit: Words,
  instructions: Words,
  records: Words,
  planning: Words,
  settings: Words,
  harness: Words,
  model: Words,
  effort: Words,
};
export const Reads = Schema.Struct({
  ...fields,
  answers: Schema.Array(Schema.Struct({ question: Words, answer: Words })),
}).check(
  Schema.makeFilter(
    ({ answers }) => new Set(answers.map((a) => a.question)).size === answers.length,
  ),
);
export type Reads = typeof Reads.Type;
export const Origin = Schema.TaggedUnion({
  planned: { request: Scope.fields.request, turn: Words, source: Words, result: Words },
  supplied: { source: Words, result: Words },
});
const scope = { project: Scope.fields.project, ticket: Positive };
const Subject = Schema.Struct({ ...scope, revision: Positive });
const Observation = Schema.TaggedUnion({
  absent: {},
  ambiguous: {},
  unavailable: {},
  selected: {
    plan: check.events.ready.fields.plan,
    origin: Origin,
    saved: Schema.Struct({
      ...scope,
      accepted: Positive,
      version: Words,
      inputs: Words,
      origin: Origin,
      reads: Reads,
    }),
    current: Schema.Struct({ ...Subject.fields, reads: Reads }),
  },
});
const decode = Schema.decodeUnknownResult(Observation, strict);

/** Independently resolve the selected publication, its inputs and today's reads by ticket.
 * A temporary read failure is distinct from a successful lookup with missing evidence. */
export class PlanSource extends Context.Service<
  PlanSource,
  (
    view: Pick<Transaction, "head" | "read">,
    subject: typeof Subject.Type,
  ) => Result.Result<typeof Observation.Type, TicketFailure>
>()("@kampus/fabrikalfa/PlanSource") {}

/** What changed in the words a person accepted: the title, the body and the criteria that count. */
function wording(accepted: Brief, today: Brief) {
  const changes: Difference[] = [];
  for (const field of ["title", "titleVersion", "body", "bodyVersion"] as const)
    if (accepted[field] !== today[field]) changes.push({ _tag: "requirement", field });
  const remaining = new Map(today.criteria.map((line) => [line.id, line]));
  for (const line of accepted.criteria) {
    const { id } = line;
    const next = remaining.get(id);
    if (!next) {
      changes.push({ _tag: "criterion", id, field: "removed" });
      continue;
    }
    remaining.delete(id);
    for (const field of ["words", "version", "opening"] as const)
      if (line[field] !== next[field]) changes.push({ _tag: "criterion", id, field });
    if ((line.state === "dropped") !== (next.state === "dropped"))
      changes.push({ _tag: "criterion", id, field: "counts" });
  }
  for (const id of remaining.keys()) changes.push({ _tag: "criterion", id, field: "added" });
  return changes;
}
export const sameBrief = (accepted: Brief, today: Brief) => wording(accepted, today).length === 0;

export function differences(accepted: Brief, today: Brief, saved: Reads, current: Reads) {
  const changes = wording(accepted, today);
  for (const field of Record.keys(fields))
    if (saved[field] !== current[field]) changes.push({ _tag: "read", field });
  const answers = new Map(current.answers.map(({ question, answer }) => [question, answer]));
  for (const { question, answer } of saved.answers) {
    if (answers.get(question) !== answer) changes.push({ _tag: "answer", question });
    answers.delete(question);
  }
  for (const question of answers.keys()) changes.push({ _tag: "answer", question });
  return changes;
}

function complete(plan: NonNullable<Brief["plan"]>) {
  const ids = new Set<string>();
  const links = new Set<string>();
  const valid = Schema.is(Words);
  for (const { publication } of [...plan.parts, ...plan.corrections]) {
    if (!publication) return false;
    const { id, address, createdAt, updatedAt } = publication;
    if (
      !valid(id) ||
      !valid(address) ||
      ids.has(id) ||
      links.has(address) ||
      createdAt !== updatedAt
    )
      return false;
    ids.add(id);
    links.add(address);
  }
  return true;
}

export function comparePlan(
  subject: typeof Subject.Type,
  today: Brief,
  revisions: ReadonlyMap<number, Brief>,
  observation: typeof Observation.Type,
): Answer {
  const { plan } = today;
  const wait = (reason: "ambiguous" | "unverified"): Answer => ({
    _tag: "wait",
    reason,
    ...(plan ? { plan } : {}),
  });
  const decoded = decode(observation);
  if (Result.isFailure(decoded)) return wait("unverified");
  return Observation.match(decoded.success, {
    absent: (): Answer => (plan ? wait("unverified") : { _tag: "absent" }),
    ambiguous: () => wait("ambiguous"),
    unavailable: () => wait("unverified"),
    selected: ({ plan: verified, origin, saved, current }): Answer => {
      if (!plan || !Equal.equals(plan, verified) || !complete(plan)) return wait("unverified");
      const { project, ticket, accepted, version, inputs, source, result } = plan;
      const { reads: before, ...record } = saved;
      const { reads: after, ...now } = current;
      const original = revisions.get(accepted);
      if (
        !original ||
        project !== subject.project ||
        ticket !== subject.ticket ||
        !Equal.equals(now, subject) ||
        !Equal.equals(record, { project, ticket, accepted, version, inputs, origin }) ||
        source !== origin.source ||
        result !== origin.result
      )
        return wait("unverified");
      const changes = differences(original, today, before, after);
      return Array.isArrayNonEmpty(changes)
        ? { _tag: "stale", plan, differences: changes }
        : { _tag: "ready", brief: today, plan };
    },
  });
}
