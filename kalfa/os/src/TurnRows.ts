/** What a project saves about paid turns, and what those rows come to. */
import { HumanId, KeyId, ProjectId, Sender } from "@kalfa/identity";
import { child, type Entry, EntryId, EntryName, Revision, type Transaction } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { type Array, Equal, Result, Schema } from "effect";

import { Outside } from "./Job.ts";
import { access } from "./Read.ts";
import { rows, strict } from "./TreeLedger.ts";

type Reads = Pick<Transaction, "read" | "head" | "get">;
export const turns = "os/turns";
export const budgets = "os/budgets";
/** Every budget is in this currency. A cost in another one cannot be compared with it. */
const currency = "USD";
/** After this many turns with no cost in dollars the next one waits until the person who pays looks. */
const unpricedLimit = 10;

const Uuid = Schema.String.check(Schema.isUUID(4));
const TurnId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.:-]{1,255}$/u));
const Cost = Schema.Struct({
  amount: Schema.Finite,
  currency: Schema.NonEmptyString.check(Schema.isMaxLength(32)),
});
/** What the paying computer sends. It names no holder, no sender and no payer. */
export const Ask = Schema.Struct({ reference: Uuid, turn: TurnId, attempt: Uuid });
export type Ask = typeof Ask.Type;
/** What a harness said that gives no turn a cost. These are totals of a whole session, so nobody adds them up. */
const Seen = Schema.Struct({
  lowerTotal: Schema.optionalKey(Cost),
  otherCurrency: Schema.optionalKey(Cost),
  unreadable: Schema.optionalKey(Schema.Literal(true)),
});
export const Report = Schema.TaggedUnion({
  ended: {
    ...Ask.fields,
    reason: Schema.Literals([
      "end_turn",
      "max_tokens",
      "max_turn_requests",
      "refusal",
      "cancelled",
    ]),
  },
  malformed: Ask.fields,
  stuck: Ask.fields,
  refused: Ask.fields,
  unknown: Ask.fields,
  cost: {
    ...Ask.fields,
    cost: Schema.NullOr(Cost),
    count: Schema.Natural,
    seen: Schema.optionalKey(Seen),
  },
});
export type Report = typeof Report.Type;

export const Reservation = Schema.Struct({ holder: Process.Id, version: Schema.Natural });
/** What a step says about the turn it wants. The project adds the rest from its own rows. */
export const Request = Schema.Struct({
  reference: Uuid,
  agent: Sender.cases.agent,
  /** The reserved work, and the version it was reserved under. */
  work: Schema.NonEmptyString,
  reservation: Schema.Natural,
  /** The brief or commit this turn works on. */
  about: Schema.NonEmptyString,
});
export type Request = typeof Request.Type;
const Step = {
  name: Process.Name,
  id: Process.Id,
  program: Schema.NonEmptyString,
  version: Schema.NonEmptyString,
};
/** What every requested turn says, whatever asked for it. */
const common = {
  reference: Uuid,
  agent: Sender.cases.agent,
  project: ProjectId,
  computer: Process.Place,
  room: Schema.NonEmptyString,
  send: EntryId,
  senders: Schema.NonEmptyArray(Sender),
  payer: HumanId,
};
/** A turn for reserved ticket work. */
export const JobAsked = Schema.TaggedStruct("job", {
  ...Request.fields,
  ...common,
  step: Schema.Struct(Step),
  /** The outermost job: a script a script calls works, and spends, for the one that called it. */
  job: Process.Id,
  /** What this turn is paid from, and who alone may raise it. Nobody may for a job the start file started. */
  budget: Schema.Struct({ key: EntryId, person: Schema.NullOr(HumanId) }),
  /** Whose session the agent works in. */
  person: HumanId,
});
export type JobAsked = typeof JobAsked.Type;
/**
 * A turn that answers one post which names an agent. Its reference is the id of that mention's own send, so one mention has one turn.
 * `room` is where the post is, and the step's room is the agent's own. The post's words are never in here.
 */
export const MentionAsked = Schema.TaggedStruct("mention", {
  ...common,
  /** The agent's own process, and the room it lives in. */
  step: Schema.Struct({ ...Step, room: Schema.NonEmptyString }),
  /** The digest of the agent's start, the person who asks, the room and the agent. Only a turn of the same one holds the next. */
  session: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u)),
  post: ProcessLedger.Addressed.fields.send,
  /** What the payer's agents may spend in this room. */
  budget: Schema.Struct({ key: EntryId, person: HumanId }),
});
export type MentionAsked = typeof MentionAsked.Type;
export const Asked = Schema.Union([JobAsked, MentionAsked]);
export type Asked = typeof Asked.Type;

export const Why = Schema.Literals([
  "ended",
  "lost",
  "changed",
  "access",
  "payer",
  /** The turn went further under an earlier attempt. */
  "over",
  /** The post that asked for it is not there any more. */
  "removed",
]);
/** What the paying computer is told when it asks for the words of a mention. Its no is final. */
export const Words = Schema.TaggedUnion({
  words: { text: Schema.String },
  no: { why: Why },
});
export type Words = typeof Words.Type;
export const Evidence = Schema.Struct({
  registration: Revision,
  reservation: Schema.NullOr(Reservation),
  /** Null for a mention, which works on no brief. */
  about: Schema.NullOr(Schema.NonEmptyString),
  /** Where the room of the mentioning post stood. */
  posts: Schema.optionalKey(Revision),
  members: Revision,
  tree: Revision,
  grants: Revision,
  pauses: Revision,
  turns: Revision,
  /** Turns that a yes started and that are not settled. */
  open: Schema.Array(Uuid),
  budget: Schema.NullOr(Schema.Struct({ row: Schema.NullOr(EntryId), amount: Schema.Finite })),
  spend: Schema.Struct({
    known: Schema.Finite,
    missing: Schema.Natural,
    others: Schema.Array(Cost),
  }),
});
export type Evidence = typeof Evidence.Type;
const Decided = Schema.TaggedUnion({
  /** `computer` is the key that asked. The first yes ties the turn to it. */
  yes: { ...Ask.fields, computer: KeyId, evidence: Evidence, at: Schema.Finite },
  no: { ...Ask.fields, why: Why, evidence: Evidence, at: Schema.Finite },
});
const Told = Schema.TaggedStruct("told", { report: Report, at: Schema.Finite });
const Row = Schema.Union([JobAsked, MentionAsked, Decided, Told]);
const decodeRow = Schema.decodeUnknownResult(Row, strict);
export const Budget = Schema.Struct({
  key: EntryId,
  amount: Schema.Finite,
  /** The row this one raises. Null for the project's own setting. */
  from: Schema.NullOr(EntryId),
  at: Schema.Finite,
});
const decodeBudget = Schema.decodeUnknownResult(Budget, strict);

export const reportId = (report: Report) =>
  child(
    EntryName.make(
      report._tag === "cost"
        ? "cost-" + report.count
        : report._tag === "unknown"
          ? "unknown"
          : "end",
    ),
    EntryId.make(report.reference),
  );
export const setId = (key: EntryId) => child(EntryName.make("set"), key);

/** One requested turn, as its rows leave it. */
export interface Turn {
  readonly asked: Asked;
  revision: Revision;
  /** The turn id comes from inside the agent's program, so the first row that names it ties it. */
  turn?: string;
  /** The computer that heard the first yes. The turn is that one's alone, and there is none before a yes. */
  computer?: KeyId;
  no?: typeof Why.Type;
  end?: Exclude<Report["_tag"], "cost" | "unknown">;
  unknown: boolean;
  costs: number;
  /** Where its first cost report stands, with or without an amount. */
  told?: number;
  /** The most that was reported in the budget's currency. It never goes down or away. */
  known?: { readonly amount: number; readonly position: number };
  /** The most that was reported in each other currency, and where the first of them stands. */
  other?: { readonly most: Map<string, number>; readonly position: number };
  /** The newest session total in a currency the turn's cost cannot be told in, by the count of its report. */
  foreign?: {
    readonly total: typeof Cost.Type;
    readonly count: number;
    /** Where this amount was first said. */
    readonly position: number;
  };
}
/** The process a turn is counted for: the outermost job, or the mentioned agent itself. */
export const jobOf = (asked: Asked) => (asked._tag === "job" ? asked.job : asked.step.id);
/** Settled once nothing more is owed. A turn that never started has no cost to wait for. */
const settled = ({ end, costs }: Turn) => end === "refused" || (!!end && costs > 0);
export const open = (turn: Turn) => turn.computer !== undefined && !settled(turn);

const take = (turn: Turn, report: Report, position: number) => {
  if (report._tag === "unknown") turn.unknown = true;
  else if (report._tag !== "cost") turn.end = report._tag;
  else {
    turn.costs++;
    turn.told ??= position;
    const { cost, seen } = report;
    const said = seen?.otherCurrency;
    // Each later report says it again. Only a new amount asks a person to look again.
    // One that comes after a later one is old news.
    if (said && report.count > (turn.foreign?.count ?? -1)) {
      const total = { amount: said.amount, currency: said.currency.toUpperCase() };
      const again = Equal.equals(total, turn.foreign?.total);
      turn.foreign = {
        total,
        count: report.count,
        position: again && turn.foreign ? turn.foreign.position : position,
      };
    }
    if (!cost || cost.amount < 0) return;
    const unit = cost.currency.toUpperCase();
    if (unit !== currency) {
      turn.other ??= { most: new Map(), position };
      turn.other.most.set(unit, Math.max(turn.other.most.get(unit) ?? 0, cost.amount));
    } else if (!turn.known || cost.amount > turn.known.amount)
      turn.known = { amount: cost.amount, position: turn.known?.position ?? position };
  }
};

/** Read every row, in order. A row nobody can read fails the whole read: a lost cost is not a small loss. */
export const book = (tx: Pick<Transaction, "read" | "head">) =>
  Result.gen(function* () {
    const all = new Map<string, Turn>();
    const attempts = new Map<string, typeof Decided.Type>();
    const tied = new Map<string, string>();
    for (const row of yield* rows(tx, turns)) {
      const body = yield* decodeRow(row.body);
      if (body._tag === "job" || body._tag === "mention") {
        all.set(body.reference, {
          asked: body,
          revision: row.revision,
          unknown: false,
          costs: 0,
        });
        continue;
      }
      const ids = body._tag === "told" ? body.report : body;
      const turn = all.get(ids.reference);
      if (!turn) return yield* Result.fail(new Error("a turn without its request"));
      turn.turn ??= ids.turn;
      turn.revision = row.revision;
      tied.set(ids.turn, ids.reference);
      if (body._tag === "told") take(turn, body.report, row.position);
      else {
        attempts.set(body.attempt, body);
        if (body._tag === "yes") turn.computer ??= body.computer;
        else turn.no ??= body.why;
      }
    }
    return { all, attempts, tied };
  });
export type Book = Result.Result.Success<ReturnType<typeof book>>;

/** The newest amount of one budget, and where it stands. */
export const budgetOf = (tx: Pick<Transaction, "read" | "head">, key: EntryId) =>
  Result.gen(function* () {
    let newest: { row: Entry; amount: number } | undefined;
    for (const row of yield* rows(tx, budgets)) {
      const body = yield* decodeBudget(row.body);
      if (body.key === key) newest = { row, amount: body.amount };
    }
    return newest;
  });

// Whole millionths of a dollar. Sums of fractions drift, and a drift may not start a turn.
export const micros = (amount: number) =>
  Math.min(Number.MAX_VALUE, Math.round(amount * 1_000_000) / 1_000_000);
/** What one budget paid so far, as reported. A missing cost is counted, never taken as zero.
 * `looked` is where the budget's newest row stands: its person was shown everything before it. */
export function spend(turnsOf: Iterable<Turn>, key: EntryId, looked = 0) {
  let known = 0;
  let missing = 0;
  const unpriced = { at: 0, count: 0, waits: false };
  let mixed = 0;
  const others: (typeof Cost.Type)[] = [];
  for (const turn of turnsOf) {
    if (turn.asked.budget.key !== key) continue;
    if (turn.known) known = Math.min(Number.MAX_VALUE, known + turn.known.amount);
    else if (turn.end !== "refused" && turn.told !== undefined) {
      missing++;
      unpriced.at = Math.max(unpriced.at, turn.told);
      if (turn.told > looked) unpriced.count++;
    }
    for (const [currency, amount] of turn.other?.most ?? []) others.push({ amount, currency });
    // Two currencies for one turn cannot be compared, so a person has to look.
    if (turn.foreign) mixed = Math.max(mixed, turn.foreign.position);
    if (turn.known && turn.other) mixed = Math.max(mixed, turn.known.position, turn.other.position);
  }
  unpriced.waits = unpriced.count >= unpricedLimit;
  return { known: micros(known), missing, others, mixed, unpriced };
}

/** The rooms these people may enter now, or nothing when one of them is no member. A ledger nobody can read is a failure. */
export const gateOf = (
  tx: Pick<Transaction, "read" | "head">,
  project: ProjectId,
  senders: Array.NonEmptyReadonlyArray<Sender>,
) =>
  Result.match(access(tx, project, senders), {
    onSuccess: ({ gate }) => Result.succeed(gate),
    onFailure: (error) =>
      error.reason === "unavailable" ? Result.fail(error) : Result.succeed(undefined),
  });

/** What one job's budget stands at, for whoever shows it or raises it. Each of these people must be able to read every room
 * it is spent in. If not, they hear nothing, as for a job that asked for no turn or does not exist. */
export function facts(
  reader: { readonly project: ProjectId; readonly senders: Array.NonEmptyReadonlyArray<Sender> },
  job: typeof Process.Id.Type,
  tx: Pick<Transaction, "read" | "head">,
) {
  return Result.gen(function* () {
    const gate = yield* gateOf(tx, reader.project, reader.senders);
    const { all } = yield* book(tx);
    const key = EntryId.make(job);
    const own = [...all.values()].filter(({ asked }) => asked.budget.key === key);
    const [first] = own;
    const canRead = own.every(
      ({ asked }) => gate && Result.isSuccess(gate.check(asked.room, "read")),
    );
    if (!first || !canRead) return undefined;
    const saved = yield* budgetOf(tx, key);
    const looked = saved?.row.position ?? 0;
    const { mixed, unpriced, ...spent } = spend(own, key, looked);
    return {
      /** Who alone may raise it. Null for a job of the start file. */
      person: first.asked.budget.person,
      /** The row a raise starts from. There is none before the first paid start. */
      budget: saved ? { row: saved.row.id, amount: saved.amount } : null,
      ...spent,
      /** What cannot be compared with the budget: session totals, which nobody adds up, beside the costs in `others`. */
      mixed: {
        /** Where the newest of it stands. A raise sends it back, so it never covers what its person was not shown. */
        at: mixed,
        /** Nobody looked at it yet, so no paid turn starts. */
        waits: mixed > looked,
        totals: own.flatMap(({ foreign }) => (foreign ? [foreign.total] : [])),
      },
      /** The turns behind `missing`: where the newest stands, how many nobody looked at yet, and whether those hold the
       * next turn. A raise sends back `missing` and `at`, which together name exactly the turns its person was shown. */
      unpriced,
      open: own.filter(open).map(({ asked, unknown, end }) => ({
        reference: asked.reference,
        payer: asked.payer,
        unknown: unknown && !end,
      })),
    };
  });
}

/** The unsettled turns a stop question has to show. Asked by the outermost job alone, so a step that ended hides none. */
export function outside(job: typeof Process.Id.Type, tx: Reads): readonly Outside[] {
  const facts: Outside[] = [];
  for (const turn of Result.getOrThrow(book(tx)).all.values())
    if (jobOf(turn.asked) === job && open(turn))
      facts.push(
        Outside.cases.turn.make({
          id: turn.asked.reference,
          revision: String(turn.revision),
          room: turn.asked.room,
          payer: turn.asked.payer,
          active: !turn.end,
          amount: turn.known?.amount ?? null,
        }),
      );
  return facts;
}
