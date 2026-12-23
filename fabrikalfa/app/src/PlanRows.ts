/**
 * A plan's own rows in the project's history: what the planner's turn read, then each numbered part, then corrections. The ticket's
 * recorded plan points to them, and the plan check reads them back. Only the tracker's guard lets a row in.
 */
import { Positive } from "@kalfa/fabrika/tickets/read_ticket";
import { BlobId, Path } from "@kalfa/git/Tree";
import type { ProjectId } from "@kalfa/identity";
import {
  child,
  type Entry,
  EntryId,
  EntryName,
  type LedgerAdmission,
  type Transaction,
} from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { Equal, Option, Result, Schema } from "effect";

import { split } from "./PlanAnswer.ts";
import { Origin, type PlanSource, Reads, sameBrief } from "./Plans.ts";
import {
  type Checked,
  entriesOf,
  history,
  idOf,
  strict,
  type TicketFailure,
} from "./TicketHistory.ts";

const Words = Program.NonBlankString;
/** What the starting commit holds at a path. */
const Held = Schema.TaggedUnion({
  file: { id: BlobId },
  nothing: {},
  /** A folder, a link, a submodule or a file over the limit. It has no content id to compare. */
  other: { holds: Schema.Literals(["folder", "link", "submodule", "large"]) },
});
/** The files a plan relies on. `unknown` never means that it relies on nothing. */
const Files = Schema.TaggedUnion({
  known: { files: Schema.NonEmptyArray(Schema.Struct({ path: Path, held: Held })) },
  unknown: { why: Schema.Literals(["missing", "unreadable", "many", "mismatch"]) },
});
const about = { ticket: Positive, revision: Positive, inputs: Words, reads: Reads, files: Files };
const { request, turn, result } = Origin.cases.planned.fields;
/** What the planner's host knows: the ticket's revision it read, the request that bought the turn, and what the turn had to go on. */
const Turned = Schema.Struct({ ...about, request, turn, result });
export type Turned = typeof Turned.Type;
const Row = Schema.TaggedUnion({
  planned: { ...about, plan: Words, origin: Origin.cases.planned },
  part: { plan: Words, number: Positive, of: Positive, text: Words },
  /** Text added after the last part. The later one counts. */
  correction: { plan: Words, text: Words },
});
const decode = Schema.decodeUnknownResult(Row, strict);
const encode = Schema.encodeSync(Row);

/** The first name of the stream. Its rows pass the tracker's admission alone. */
export const prefix = "plans/";
const stream = (project: ProjectId) => prefix + project;
/** A repeat of the request that bought the turn finds the same ids. A plan is named by its first row. */
const plannedId = (asked: Checked["request"]) => child(EntryName.make("planned"), idOf(asked));
const partId = (asked: Checked["request"], number: number) =>
  child(EntryName.make("part-" + number), idOf(asked));

/** The rows of a new plan, in the order they are saved. */
export const rowsFor = (value: Turned, text: string, limit?: number) =>
  Result.gen(function* () {
    const {
      request: asked,
      turn,
      result,
      ...rest
    } = yield* Schema.decodeUnknownResult(Turned, strict)(value);
    const version = plannedId(asked);
    const source = "ticket/" + rest.ticket + "/plan/" + version;
    const planned = Row.cases.planned.make({
      ...rest,
      plan: version,
      origin: { _tag: "planned", request: asked, turn, source, result },
    });
    const texts = split(text, limit);
    const parts = texts.map((text, i) => ({
      id: partId(asked, i + 1),
      row: { _tag: "part", plan: version, number: i + 1, of: texts.length, text },
    }));
    const rows = [];
    for (const { id, row } of [{ id: version, row: planned }, ...parts])
      rows.push({ id, body: encode(yield* decode(row)) });
    return { ...rest, version, rows };
  });

/** Builds the plan again from its rows alone. Nothing, unless they are exactly its own: all of them, once, in order. */
function rebuild(entries: readonly Entry[], version: string) {
  const mine = [];
  for (const { id, type, arrivedAt, body } of entries) {
    const row = decode(body);
    if (Result.isFailure(row) || row.success._tag !== type) return undefined;
    if (row.success.plan === version) mine.push({ id, arrivedAt, row: row.success });
  }
  const [head, ...rest] = mine;
  if (!head || !Row.guards.planned(head.row) || head.id !== version) return undefined;
  const { origin, inputs } = head.row;
  const parts = [];
  const corrections = [];
  for (const { id, arrivedAt, row } of rest) {
    const link = (kind: string, number: number) => ({
      id,
      address: origin.source + "/" + kind + "/" + number,
      createdAt: arrivedAt,
      updatedAt: arrivedAt,
    });
    if (Row.guards.part(row)) {
      const number: number = parts.length + 1;
      if (row.number !== number) return undefined;
      parts.push({ text: row.text, of: row.of, publication: link("part", number) });
    } else if (Row.guards.correction(row))
      corrections.push({
        text: row.text,
        publication: link("correction", corrections.length + 1),
      });
    else return undefined;
  }
  const [one, ...more] = parts.map(({ of, ...part }) => (of === parts.length ? part : undefined));
  if (!one || !more.every((part) => part !== undefined)) return undefined;
  const { source, result } = origin;
  return {
    planned: head.row,
    plan: { source, version, inputs, result, parts: [one, ...more] as const, corrections },
  };
}

type Append = (
  tx: Transaction,
  entry: LedgerAdmission.Incoming,
) => Result.Result<void, TicketFailure>;
/** Saves one row, or finds the one its id already has. `may` is asked only before a write. */
export const planRows = (append: Append) => ({
  add: <A>(
    tx: Transaction,
    project: ProjectId,
    { id, body }: { readonly id: EntryId; readonly body: typeof Row.Encoded },
    may: () => Result.Result<A | undefined, TicketFailure>,
  ) =>
    Result.gen(function* () {
      const saved = tx.get(stream(project), id);
      if (Option.isSome(saved))
        return Equal.equals(saved.value.body, body) ? undefined : ("changed" as const);
      const refused = yield* may();
      if (refused === undefined)
        yield* append(tx, { stream: stream(project), id, type: body._tag, body, metadata: {} });
      return refused;
    }),
  /** Whether another plan's first row came after this one's. A plan without rows here has no place in that order. */
  isNewer: (tx: Transaction, project: ProjectId, other: string, version: EntryId) => {
    const mine = tx.get(stream(project), version);
    const theirs = Schema.is(EntryId)(other) ? tx.get(stream(project), other) : Option.none();
    return (
      Option.isSome(mine) && Option.isSome(theirs) && theirs.value.position > mine.value.position
    );
  },
  read: (tx: Transaction, project: ProjectId, version: string) =>
    Result.map(entriesOf(tx, stream(project)), (entries) => rebuild(entries, version)?.plan),
});

/**
 * Finds the plan a ticket has now and proves it by its rows. `today` says what the project reads now. It checks nobody's rights, so only
 * `bindPlan` of the tracker calls it, after its own check.
 */
export const planSource =
  (
    computer: Checked["computer"],
    today: (...asked: Parameters<PlanSource["Service"]>) => Result.Result<Reads, TicketFailure>,
  ): PlanSource["Service"] =>
  (view, subject) =>
    Result.gen(function* () {
      const { project, ticket } = subject;
      const { tickets, revisions } = yield* history(view, { project, computer });
      const plan = tickets.get(ticket)?.brief.plan;
      if (!plan) return { _tag: "absent" } as const;
      const { accepted, version, request } = plan;
      const saved = rebuild(yield* entriesOf(view, stream(project)), version);
      const words = revisions.get(ticket);
      const read = saved && words?.get(saved.planned.revision);
      const recorded = words?.get(accepted);
      // The ticket may have moved while the parts were saved, but not its words.
      if (!saved || !read || !recorded || !sameBrief(read, recorded))
        return { _tag: "unavailable" } as const;
      const { inputs, origin, reads, ticket: planned } = saved.planned;
      return {
        _tag: "selected",
        plan: { ...saved.plan, project, ticket, accepted, request },
        origin,
        saved: { project, ticket: planned, accepted, version, inputs, origin, reads },
        current: { ...subject, reads: yield* today(view, subject) },
      } as const;
    });
