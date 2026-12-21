import { drop } from "@kalfa/fabrika/tickets/drop_criterion";
import type { brief } from "@kalfa/fabrika/tickets/read_ticket";
import { record } from "@kalfa/fabrika/tickets/record_evidence";
import { reopen } from "@kalfa/fabrika/tickets/reopen_criterion";
import { Array, Equal, Match, Schema } from "effect";

import type { Checked } from "./TicketHistory.ts";

const target = record.input.fields.args.fields;
const decision = drop.input.fields.args.fields;
const Positive = target.ticket;
const Words = decision.reason;
export const edits = {
  add: { ticket: Positive, expected: Positive, words: Words },
  reword: { ...target, version: Positive, words: Words },
};
export const changes = {
  ...edits,
  meet: { ...target, evidence: record.input.fields.evidence },
  drop: decision,
  reopen: reopen.input.fields.args.fields,
};
const Change = Schema.TaggedUnion(changes);
type Change = typeof Change.Type;
type Line = Brief["criteria"][number];
type Brief = typeof brief.Type;
export const outcomes = {
  remaining: record.events.remaining.fields,
  closed: record.events.closed.fields,
  reopened: reopen.events.reopened.fields,
};
const Outcome = Schema.TaggedUnion(outcomes);

export function open(id: number, words: string, version = 1, opening = 1): Line {
  return { id, words, version, opening, state: "open", evidence: [] };
}

const subject = (project: string, ticket: number, line: Line) => ({
  project,
  ticket,
  criterion: line.id,
  version: line.version,
  opening: line.opening,
});

function revise(brief: Brief, checked: Checked, change: Change): Line | undefined {
  if (Change.guards.add(change)) return open(brief.criteria.length + 1, change.words);
  const line = brief.criteria.find(({ id }) => id === change.criterion);
  if (!line || line.opening !== change.opening) return;
  return Match.valueTags(change, {
    reword: ({ words, version }) =>
      version === line.version && words !== line.words
        ? open(line.id, words, version + 1, line.opening + 1)
        : undefined,
    reopen: () =>
      line.state === "open" ? undefined : open(line.id, line.words, line.version, line.opening + 1),
    meet: ({ evidence }) => {
      const { source: _source, reference: _reference, kind: _kind, ...offered } = evidence;
      if (
        line.state !== "open" ||
        !Equal.equals(offered, subject(checked.project, brief.ticket, line))
      )
        return;
      return { ...line, state: "met", evidence: [evidence] } as const;
    },
    drop: ({ reason }) => {
      const [actor] = checked.senders;
      if (line.state !== "open" || "owner" in actor) return;
      return { ...line, state: "dropped", person: actor.id, reason } as const;
    },
  });
}

function result(brief: Brief, project: string, changed: Line): typeof Outcome.Type | undefined {
  const { ticket, revision, criteria } = brief;
  if (changed.state === "open")
    return { _tag: "reopened", ticket, revision, opening: changed.opening };
  const remaining = criteria.filter((line) => line.state === "open");
  if (Array.isArrayNonEmpty(remaining))
    return { _tag: "remaining", remaining: { ticket, revision, criteria: remaining } };
  const finished = criteria.flatMap<(typeof Outcome.cases.closed.Type.close.criteria)[number]>(
    (line) => {
      const fields = subject(project, ticket, line);
      if (line.state === "met")
        return [{ _tag: "met", ...fields, evidence: line.evidence[0] } as const];
      if (line.state === "dropped")
        return [{ _tag: "dropped", ...fields, person: line.person, reason: line.reason } as const];
      return [];
    },
  );
  if (!Array.isArrayNonEmpty(finished)) return;
  return {
    _tag: "closed",
    close: { ...subject(project, ticket, changed), revision, criteria: finished },
  };
}

export function statusOf(
  criteria: Brief["criteria"],
  assignee: Brief["assignee"],
): Brief["status"] {
  if (criteria.length && criteria.every((line) => line.state !== "open")) return "done";
  return assignee ? "in_progress" : "triage";
}

/** Replay uses the saved evidence. Only new offers consult a source, at the write. */
export function applyCriterion(current: Brief, checked: Checked, change: Change) {
  const changed = revise(current, checked, change);
  if (!changed) return;
  const criteria = Change.guards.add(change)
    ? [...current.criteria, changed]
    : current.criteria.map((line) => (line.id === changed.id ? changed : line));
  const brief: Brief = {
    ...current,
    criteria,
    revision: current.revision + 1,
    status: statusOf(criteria, current.assignee),
  };
  const answer = result(brief, checked.project, changed);
  return answer && { brief, result: answer };
}
