/**
 * A plan's own rows in the project's history: the planner's turn and how it ended, then what the turn read, each numbered part, and
 * corrections. The ticket's recorded plan points to them, and the plan check reads them back. Only the tracker's guard lets a row in.
 */
import { Work } from "@kalfa/agents/program";
import { Positive } from "@kalfa/fabrika/tickets/read_ticket";
import { prepared, Question } from "@kalfa/fabrika/work/plan_work";
import { BlobId, Path } from "@kalfa/git/Tree";
import { type ProjectId, Sender } from "@kalfa/identity";
import {
  child,
  type Entry,
  EntryId,
  EntryName,
  type LedgerAdmission,
  type Transaction,
} from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { Equal, Option, Result, Schema } from "effect";

import { split } from "./PlanAnswer.ts";
import { Origin, type PlanSource, Reads, sameBrief } from "./Plans.ts";
import { Version } from "./RoleBriefs.ts";
import {
  type Checked,
  entriesOf,
  history,
  idOf,
  strict,
  type TicketFailure,
  unavailable,
  type View,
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
export type Files = typeof Files.Type;
const read = { ticket: Positive, revision: Positive, inputs: Words, reads: Reads };
const about = { ...read, files: Files };
const { request, turn, result } = Origin.cases.planned.fields;
/** What the planner's host knows: the ticket's revision it read, the request that bought the turn, and what the turn had to go on. */
const Turned = Schema.Struct({ ...about, request, turn, result });
export type Turned = typeof Turned.Type;
/** One planning turn and what became of it. No row holds its prompt, or an answer that could not be read. */
const turnRows = {
  /** Saved before the prompt is sent. A repeat of the request finds the same turn here, and never buys another. */
  asked: {
    ...read,
    id: Program.DeliveryId,
    request,
    job: Process.Id,
    agent: Sender.cases.agent,
    session: Schema.Struct({ start: Process.Id, work: Work }),
    reservation: Schema.Struct({ work: Words, version: Positive }),
    /** What the turn is asked to be paid for with, so that a repeat after a restart is the same ask. */
    roleBrief: Version,
    reference: turn,
  },
  /** How the request ended. It is saved before anyone is told. */
  answered: {
    id: Program.DeliveryId,
    ticket: Positive,
    job: Process.Id,
    outcome: Schema.TaggedUnion({
      /** The ticket's plan already fit, so no turn was bought. The program can send the request again, and that buys none either. */
      ready: {},
      plan: { text: Words, files: Files },
      question: {
        question: Question.fields.question,
        choices: Schema.Array(
          Schema.Struct({
            ...Question.fields.choices.value.fields,
            prepared: Schema.optionalKey(Words),
          }),
        ),
        text: Words,
        files: Files,
      },
      ended: { why: prepared.success.fields.outcome.cases.blocked.fields.why },
    }),
  },
  /** A person's answer to the question of the request `id`. The first one counts. */
  chosen: { id: Program.DeliveryId, ticket: Positive, question: Words, choice: Words },
  /** The question of `question` was shown again, under the id of the answer that no choice fitted. */
  reasked: { id: Program.DeliveryId, question: Program.DeliveryId },
};
const TurnRow = Schema.TaggedUnion(turnRows);
export type TurnRow = typeof TurnRow.Type;
const encodeTurn = Schema.encodeSync(TurnRow);
const Row = Schema.TaggedUnion({
  ...turnRows,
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
    if (Row.isAnyOf(["asked", "answered", "chosen", "reasked"])(row.success)) continue;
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

type Kind = TurnRow["_tag"];
type Of<K extends Kind> = Extract<TurnRow, { readonly _tag: K }>;
const isLike = <K extends Kind>(row: Of<K>, saved: typeof Row.Type): saved is Of<K> =>
  saved._tag === row._tag && "id" in saved && saved.id === row.id;
/** Every planning turn of the project, each kind of row by its own request's id, oldest first. */
type Turns = { readonly [K in Kind]: ReadonlyMap<string, Of<K>> };

/**
 * The rows of the planner's turns. They ask for nobody's rights: only the host that runs the turns writes them, also for someone who
 * lost access, so that nobody pays again.
 */
export const planTurns = (append: Append) => ({
  /** The row that this request already has, or this one from now on. */
  first: <K extends Kind>(
    tx: Transaction,
    project: ProjectId,
    row: Of<K>,
  ): Result.Result<Of<K>, TicketFailure> =>
    Result.gen(function* () {
      const id = child(EntryName.make(row._tag), EntryId.make(row.id));
      const saved = tx.get(stream(project), id);
      if (Option.isNone(saved)) {
        const body = encodeTurn(row);
        yield* append(tx, { stream: stream(project), id, type: row._tag, body, metadata: {} });
        return row;
      }
      const found = decode(saved.value.body);
      if (Result.isFailure(found) || !isLike(row, found.success))
        return yield* Result.fail(unavailable("a row that is not what its id says"));
      return found.success;
    }),
  all: (view: View, project: ProjectId): Result.Result<Turns, TicketFailure> =>
    Result.gen(function* () {
      const all = {
        asked: new Map<string, Of<"asked">>(),
        answered: new Map<string, Of<"answered">>(),
        chosen: new Map<string, Of<"chosen">>(),
        reasked: new Map<string, Of<"reasked">>(),
      };
      for (const { type, body } of yield* entriesOf(view, stream(project))) {
        const row = yield* Result.mapError(decode(body), unavailable);
        if (row._tag !== type) return yield* Result.fail(unavailable("a row of another type"));
        Row.match(row, {
          asked: (row) => void all.asked.set(row.id, row),
          answered: (row) => void all.answered.set(row.id, row),
          chosen: (row) => void all.chosen.set(row.id, row),
          reasked: (row) => void all.reasked.set(row.id, row),
          planned: () => undefined,
          part: () => undefined,
          correction: () => undefined,
        });
      }
      return all;
    }),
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
