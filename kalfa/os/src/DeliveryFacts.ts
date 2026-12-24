/** What the saved rows of the deliveries say of their place in a code host's queue. It asks no host. */
import type { ChangeRequest } from "@kalfa/codehost";
import type { CommitId } from "@kalfa/git/CommitId";
import type { Entry, Prefix, Revision, Transaction } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Option, Order, Result, Schema } from "effect";

import { standingOf } from "./Bindings.ts";
import { Row, stream } from "./DeliveryLedger.ts";
import type { Choice, Outside } from "./Job.ts";
import { kept } from "./Kept.ts";
import { mayMerge, states } from "./QueueLines.ts";
import { strict } from "./TreeLedger.ts";

type Reads = Pick<Transaction, "read" | "head" | "get">;
type Id = typeof Process.Id.Type;
type Fact = Extract<Outside, { readonly _tag: "queue" }>;
type Saved<T extends Row["_tag"]> = Extract<Row, { readonly _tag: T }> & {
  readonly revision: Revision;
};

/** One delivery, by its rows. */
interface History {
  readonly at: Pick<Row, "project" | "repository" | "name" | "id" | "request">;
  change?: ChangeRequest.ChangeRequestId["number"];
  commit?: CommitId;
  /** The id of its own request to queue, once one was sent. */
  own?: string;
  /** The tries that no answer has settled. */
  readonly open: Set<number>;
  /** Since when such a try is out. */
  unknown?: Revision;
  /** When the host said that it added the entry. No later try takes that back. */
  queued?: Revision;
  /** The entries it followed and did not make, each with its row. */
  readonly saw: Map<string, Revision>;
  /** The one of them that may still wait. A change has one entry at a time, so its own entry or a newer one ends it. */
  follows?: string;
  /** It has a row that does not read. `maker`: that row may be its request, so nobody knows which entry it made. */
  broken?: { readonly maker: boolean };
  leaving?: Saved<"leaving">;
  left?: Saved<"left"> & { readonly position: number };
  landed?: Saved<"landed">;
}
interface Queue {
  readonly all: Map<string, History>;
  /** The deliveries with no last row. */
  readonly open: Set<History>;
  readonly byJob: Map<Id, History[]>;
  /** Who made each entry, by the entry's request. One that no saved delivery made is a person's. */
  readonly makers: Map<string, History>;
  /** What the saved stops take out. */
  readonly owed: Set<string>;
  /** Where in the Ledger a person ended each job. */
  readonly ended: Map<Id, number>;
  /** The rows that do not even say whose they are. */
  readonly lost: { count: number };
}

const decode = Schema.decodeUnknownResult(Row, strict);
const Owner = Schema.Struct({
  project: Row.cases.left.fields.project,
  repository: Row.cases.left.fields.repository,
  name: Row.cases.left.fields.name,
  id: Row.cases.left.fields.id,
  request: Row.cases.left.fields.request,
});
const ownerOf = Schema.decodeUnknownOption(Owner);
const isTag = Schema.is(Schema.Literals(["found", "answered", "saw", "leaving", "left", "landed"]));
const Job = Schema.Struct({ id: Process.Id });
const endingOf = Schema.decodeUnknownSync(
  Schema.Struct({
    withdraw: Schema.Array(Schema.NonEmptyString),
    choice: Schema.Struct({ target: Job, owned: Schema.Array(Job) }),
  }),
);

/** Adds one row to what is known of its delivery. */
function take(one: History, row: Row, { revision, position }: Entry) {
  if ("change" in row) one.change = row.change;
  if (row._tag === "asked") {
    one.commit = row.commit;
    one.own = row.ask;
    one.open.add(row.try);
    one.unknown ??= revision;
  } else if (row._tag === "answered") {
    for (const nth of one.open)
      if (nth === row.try || (row.earlier && nth < row.try)) one.open.delete(nth);
    if (row.said === "QueueEntry") {
      one.queued ??= revision;
      delete one.follows;
    }
    if (one.open.size === 0) delete one.unknown;
  } else if (row._tag === "saw") {
    // An older row does not say which commit waits there, so it gives no fact.
    if (!row.commit) return;
    one.commit = row.commit;
    one.saw.set(row.entry, revision);
    one.follows = row.entry;
  } else if (row._tag === "leaving") one.leaving = { ...row, revision };
  else if (row._tag === "left") one.left = { ...row, revision, position };
  else if (row._tag === "landed") one.landed = { ...row, revision };
}

const queues = kept<Queue>(() => ({
  all: new Map(),
  open: new Set(),
  byJob: new Map(),
  makers: new Map(),
  owed: new Set(),
  ended: new Map(),
  lost: { count: 0 },
}));
/** Every saved delivery, and what the saved stops take out. Each row is read once, and one that does not read is noted for its own delivery. */
const queueOf = (tx: Reads, prefix?: Prefix) =>
  queues(tx, prefix, "", [stream, "os/endings"], (queue, next) => {
    const { all, open, byJob, makers, owed, ended, lost } = queue;
    for (const entry of next(stream)) {
      const row = decode(entry.body);
      const owner = Option.getOrUndefined(ownerOf(entry.body));
      if (!owner) {
        lost.count++;
        continue;
      }
      const { id } = owner;
      const key = JSON.stringify([owner.project, owner.name, id, owner.request]);
      let one = all.get(key);
      if (!one) {
        one = { at: owner, open: new Set(), saw: new Map() };
        all.set(key, one);
        open.add(one);
        byJob.set(id, [...(byJob.get(id) ?? []), one]);
      }
      if (Result.isSuccess(row)) take(one, row.success, entry);
      else one.broken = { maker: one.broken?.maker || !isTag(entry.type) };
      if (one.landed || one.left) open.delete(one);
      if (one.own) makers.set(one.own, one);
    }
    for (const { body, position } of next("os/endings")) {
      const { withdraw, choice } = endingOf(body);
      for (const entry of withdraw) owed.add(entry);
      for (const { id } of [choice.target, ...choice.owned])
        if (!ended.has(id)) ended.set(id, position);
    }
  });

/** Where an entry stands, and the row that says so. */
type Standing = Pick<Fact, "state" | "merged" | "account"> & { readonly at: Revision };
/**
 * Where an entry stands that no row speaks of, such as one whose request was refused: that says nothing of what became of the change. An end comes
 * from a last row alone, which a reading of the host backs, so this type has none.
 */
interface Untold {
  readonly state: Exclude<Fact["state"], "over" | "withdrawn" | "merged">;
  readonly at: string | undefined;
}
const isOver = ({ state }: Standing) => !mayMerge(state);
/**
 * The one further on. Of two alike that may still merge the last sighting, so that it can be told which of two entries was seen last. Each
 * delivery saves a sighting once, so a look that adds nothing changes nothing. Of two ends the first, so that what was said stays.
 */
const furthest = Order.combine(
  Order.mapInput(Order.Number, ({ state }: Standing) => -states.indexOf(state)),
  Order.mapInput(Order.Number, (one: Standing) => (isOver(one) ? one.at : -one.at)),
);

/** What one delivery's own rows say of an entry. Nothing: they do not say that it is at the host. */
function standing(one: History, entry: string, { owed, ended }: Queue): Standing | undefined {
  const { landed, left, leaving, queued, saw, unknown } = one;
  if (landed) return { state: "merged", merged: landed.merged, at: landed.revision };
  const isOwn = entry === one.own;
  // Its own entry is out by then. Of one that it only followed, the end of a job that goes on says nothing. Once the job is over, the
  // last row waits until nothing of this commit is in the queue.
  if (left && (isOwn || left.position > (ended.get(one.at.id) ?? Infinity))) {
    const end = leaving?.end;
    if (end?._tag === "withdrawn")
      return { state: "withdrawn", account: end.account, at: left.revision };
    const isOut = end?._tag === "stopped" || (end?._tag !== "over" && isOwn);
    return { state: isOut ? "withdrawn" : "over", at: left.revision };
  }
  // Every request it sent was refused.
  if (isOwn && !queued && !unknown) return;
  // The row that showed the entry, also once it is on its way out: it tells which of two was seen last.
  const waits = isOwn ? queued : saw.get(entry);
  const at = waits ?? unknown;
  if (at === undefined) return;
  if (owed.has(entry) || leaving?.out.includes(entry)) return { state: "withdrawing", at };
  return { state: waits === undefined ? "unknown" : "queued", at };
}

/** The entries of a delivery that may still merge: its own unless the host refused it, and the one that it follows. */
const entriesOf = ({ own, queued, unknown, follows }: History) => [
  ...(own !== undefined && (queued !== undefined || unknown !== undefined) ? [own] : []),
  ...(follows === undefined ? [] : [follows]),
];

/**
 * The queue entries of some jobs, one fact for each entry and each room it is followed from. While the jobs go on, an entry that is over gives none.
 * It throws when a row that does not read could be about one of these jobs. `asked`: a person ended these jobs after they read these facts. Then
 * each of those entries is told of, whatever became of it, and what else those deliveries turned out to follow, and no other.
 */
export function queueFacts(tx: Reads, prefix?: Prefix) {
  const queue = queueOf(tx, prefix);
  const { open, byJob, makers, owed, ended, lost } = queue;
  return (jobs: readonly Choice["target"][], asked?: readonly Outside[]) => {
    const mine = jobs.flatMap(({ id, room }) =>
      room ? (byJob.get(id) ?? []).map((one) => ({ one, room })) : [],
    );
    /** Whether an entry's maker, or a delivery that may be its maker, has a row that does not read. */
    const isHidden = (entry: string) => {
      const maker = makers.get(entry);
      return maker
        ? maker.broken !== undefined && open.has(maker)
        : lost.count > 0 || [...open].some(({ broken }) => broken?.maker);
    };
    /** Whether a stop of these jobs leaves the entry where it is. */
    const isTheirs = (entry: string) => {
      const maker = makers.get(entry)?.at;
      if (!maker) return true;
      if (jobs.some(({ id }) => id === maker.id)) return false;
      const saved = Result.getOrThrow(ProcessLedger.registration(tx, maker.name, maker.id));
      return standingOf(saved, maker.id) !== "gone";
    };
    const facts = (entry: string, before?: Fact): readonly Fact[] => {
      const followers = mine.filter(({ one }) => one.own === entry || one.saw.has(entry));
      const [first] = followers;
      if (!first?.one.change || !first.one.commit) return [];
      const maker = makers.get(entry);
      const known = [...new Set([...followers.map(({ one }) => one), ...(maker ? [maker] : [])])];
      const [now] = known
        .flatMap((one) => Option.toArray(Option.fromUndefinedOr(standing(one, entry, queue))))
        .sort(furthest);
      if (!asked && (!now || isOver(now))) return [];
      const untold: Untold = { state: "unknown", at: before?.revision };
      const { at, ...rest } = now ?? untold;
      // What a stop did not name, it left there.
      const theirs = asked ? (before ? before.theirs : !owed.has(entry)) : isTheirs(entry);
      const fact = {
        _tag: "queue",
        id: entry,
        revision: String(at),
        change: String(first.one.change),
        head: first.one.commit,
        ...rest,
        ...(theirs ? { theirs: true as const } : {}),
      } as const;
      return [...new Set(followers.map(({ room }) => room))].map((room) => ({ ...fact, room }));
    };
    if (asked) {
      const before = new Map(
        asked.flatMap((fact) => (fact._tag === "queue" ? [[fact.id, fact] as const] : [])),
      );
      const isLate = ({ left, at }: History) =>
        !left || left.position > (ended.get(at.id) ?? Infinity);
      const more = mine
        .filter(
          ({ one }) => isLate(one) && [one.own, ...one.saw.keys()].some((e) => e && before.has(e)),
        )
        .flatMap(({ one }) => entriesOf(one));
      return [...new Set([...before.keys(), ...more])].flatMap((e) => facts(e, before.get(e)));
    }
    const going = mine.filter(({ one }) => open.has(one));
    const entries = [...new Set(going.flatMap(({ one }) => entriesOf(one)))];
    if (lost.count > 0 || going.some(({ one }) => one.broken) || entries.some(isHidden))
      throw new Error("a delivery row that does not read may be about this job");
    return entries.flatMap((entry) => facts(entry));
  };
}

/** Whether a process is over for good. Its rows are read again only when it has new ones. */
const processes = kept<{ isGone: boolean }>(() => ({ isGone: false }));
const isGone = (tx: Reads, prefix: Prefix | undefined, { name, id }: History["at"]) =>
  processes(tx, prefix, JSON.stringify([name, id]), ["processes/" + name], (state, next) => {
    if (next("processes/" + name).length > 0)
      state.isGone =
        standingOf(Result.getOrThrow(ProcessLedger.registration(tx, name, id)), id) === "gone";
  }).isGone;

/**
 * Each delivery that followed something into the queue and has no last row, though its job is over. `unread`: how many deliveries were left out
 * because one of their rows does not read, and how many rows do not say whose they are.
 */
export function leftOpen(tx: Reads, prefix?: Prefix) {
  const { open, owed, lost } = queueOf(tx, prefix);
  let unread = lost.count;
  const all = [...open].flatMap((one) => {
    const { at, change, commit, own, broken } = one;
    if (broken) unread++;
    if (broken || change === undefined || !commit) return [];
    const isOver = Result.try(() => isGone(tx, prefix, at));
    if (Result.isFailure(isOver)) unread++;
    if (!Result.getOrElse(isOver, () => false)) return [];
    const why = one.leaving ? "leaving" : own && owed.has(own) ? "owed" : "look";
    return [{ at, change, commit, entry: entriesOf(one)[0], why } as const];
  });
  return { all, unread };
}
