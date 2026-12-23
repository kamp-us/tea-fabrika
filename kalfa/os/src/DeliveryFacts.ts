/** What the saved rows of the deliveries say of their place in a code host's queue. It asks no host. */
import type { ChangeRequest } from "@kalfa/codehost";
import type { CommitId } from "@kalfa/git/CommitId";
import type { Prefix, Revision, Transaction } from "@kalfa/ledger";
import type { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Option, Order, Result, Schema } from "effect";

import { standingOf } from "./Bindings.ts";
import { Row, stream } from "./DeliveryLedger.ts";
import type { Choice, Outside } from "./Job.ts";
import { kept } from "./Kept.ts";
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
  /** The entries it follows and did not make, the newest last, each with its row. */
  readonly saw: Map<string, Revision>;
  leaving?: Saved<"leaving">;
  left?: Saved<"left">;
  landed?: Saved<"landed">;
}
interface Queue {
  readonly all: Map<string, History>;
  /** The deliveries with no last row. */
  readonly open: Set<History>;
  readonly byJob: Map<Id, History[]>;
  /** Who made each entry, by the entry's request. One that no saved delivery made is a person's. */
  readonly makers: Map<string, History>;
  /** What the saved stops take out, each with the row that says so. */
  readonly owed: Map<string, Revision>;
}

const decode = Schema.decodeUnknownSync(Row, strict);
const owes = Schema.decodeUnknownSync(
  Schema.Struct({ withdraw: Schema.Array(Schema.NonEmptyString) }),
);

/** Adds one row to what is known of its delivery. */
function take(one: History, row: Row, revision: Revision) {
  if ("change" in row) one.change = row.change;
  if (row._tag === "asked") {
    one.commit = row.commit;
    one.own = row.ask;
    one.open.add(row.try);
    one.unknown ??= revision;
  } else if (row._tag === "answered") {
    for (const nth of one.open)
      if (nth === row.try || (row.earlier && nth < row.try)) one.open.delete(nth);
    if (row.said === "QueueEntry") one.queued ??= revision;
    if (one.open.size === 0) delete one.unknown;
  } else if (row._tag === "saw") {
    // An older row does not say which commit waits there, so it gives no fact.
    if (!row.commit) return;
    one.commit = row.commit;
    one.saw.set(row.entry, revision);
  } else if (row._tag === "leaving") one.leaving = { ...row, revision };
  else if (row._tag === "left") one.left = { ...row, revision };
  else if (row._tag === "landed") one.landed = { ...row, revision };
}

const queues = kept<Queue>(() => ({
  all: new Map(),
  open: new Set(),
  byJob: new Map(),
  makers: new Map(),
  owed: new Map(),
}));
/** Every saved delivery, and what the saved stops take out. Each row is read once. */
const queueOf = (tx: Reads, prefix?: Prefix) =>
  queues(tx, prefix, "", [stream, "os/endings"], ({ all, open, byJob, makers, owed }, next) => {
    for (const { body, revision } of next(stream)) {
      const row = decode(body);
      const { project, repository, name, id, request } = row;
      const key = JSON.stringify([project, name, id, request]);
      let one = all.get(key);
      if (!one) {
        one = { at: { project, repository, name, id, request }, open: new Set(), saw: new Map() };
        all.set(key, one);
        open.add(one);
        byJob.set(id, [...(byJob.get(id) ?? []), one]);
      }
      take(one, row, revision);
      if (one.landed || one.left) open.delete(one);
      if (one.own) makers.set(one.own, one);
    }
    for (const { body, revision } of next("os/endings"))
      for (const entry of owes(body).withdraw) if (!owed.has(entry)) owed.set(entry, revision);
  });

/** Where an entry stands, and the row that says so. */
type Standing = Pick<Fact, "state" | "merged" | "account"> & { readonly at: Revision };
/** An entry only moves on in this list. The last three are its end: from there it can no longer merge. */
const states = ["unknown", "queued", "withdrawing", "over", "withdrawn", "merged"] as const;
const isOver = ({ state }: Standing) => states.indexOf(state) > 2;
/** The one further on, and of two alike the one that was known first, so that a row which adds nothing changes nothing. */
const furthest = Order.combine(
  Order.mapInput(Order.Number, ({ state }: Standing) => -states.indexOf(state)),
  Order.mapInput(Order.Number, ({ at }: Standing) => at),
);

/** What one delivery's own rows say of an entry. Nothing: it is not at the host. */
function standing(one: History, entry: string, owed: Queue["owed"]): Standing | undefined {
  const { landed, left, leaving, queued, saw, unknown } = one;
  if (landed) return { state: "merged", merged: landed.merged, at: landed.revision };
  if (left) {
    const end = leaving?.end;
    if (end?._tag === "withdrawn")
      return { state: "withdrawn", account: end.account, at: left.revision };
    // Its own entry is out by then. One that it only followed may be in the queue still.
    const isOut = end?._tag === "stopped" || (end?._tag !== "over" && entry === one.own);
    return { state: isOut ? "withdrawn" : "over", at: left.revision };
  }
  // Every request it sent was refused, and it follows no other entry.
  if (entry === one.own && !queued && !unknown && saw.size === 0) return;
  const out = owed.get(entry) ?? (leaving?.out.includes(entry) ? leaving.revision : undefined);
  if (out !== undefined) return { state: "withdrawing", at: out };
  const waits = entry === one.own ? queued : saw.get(entry);
  if (waits !== undefined) return { state: "queued", at: waits };
  return unknown === undefined ? undefined : { state: "unknown", at: unknown };
}

/** The entry that a delivery follows: its own unless the host refused it, else the newest that it saw. */
function entryOf({ own, queued, unknown, leaving, saw }: History, owed: Queue["owed"]) {
  const isAsked = queued !== undefined || unknown !== undefined;
  if (own && (isAsked || owed.has(own) || leaving?.out.includes(own))) return own;
  return [...saw.keys()].at(-1);
}

/**
 * The queue entries of some jobs, one fact for each. While the jobs go on, an entry that is over gives none. `asked`: a person ended these jobs
 * after they read these facts, so each of those entries is told of, whatever became of it, and no other.
 */
export function queueFacts(tx: Reads, prefix?: Prefix) {
  const { byJob, makers, owed } = queueOf(tx, prefix);
  return (jobs: readonly Choice["target"][], asked?: readonly Outside[]) => {
    const mine = jobs.flatMap(({ id, room }) =>
      room ? (byJob.get(id) ?? []).map((one) => ({ one, room })) : [],
    );
    /** Whether a stop of these jobs leaves the entry where it is. */
    const isTheirs = (entry: string) => {
      const maker = makers.get(entry)?.at;
      if (!maker) return true;
      if (jobs.some(({ id }) => id === maker.id)) return false;
      const saved = Result.getOrThrow(ProcessLedger.registration(tx, maker.name, maker.id));
      return standingOf(saved, maker.id) !== "gone";
    };
    const fact = (entry: string, before?: Fact): readonly Fact[] => {
      const followers = mine.filter(({ one }) => one.own === entry || one.saw.has(entry));
      const [first] = followers;
      if (!first?.one.change || !first.one.commit) return [];
      const maker = makers.get(entry);
      const known = [...followers.map(({ one }) => one), ...(maker ? [maker] : [])];
      const [now] = known
        .flatMap((one) => Option.toArray(Option.fromUndefinedOr(standing(one, entry, owed))))
        .sort(furthest);
      if (!before && (!now || isOver(now))) return [];
      const { at, ...rest } = now ?? { state: "over" as const, at: before?.revision };
      return [
        {
          _tag: "queue",
          id: entry,
          revision: String(at),
          room: first.room,
          change: String(first.one.change),
          head: first.one.commit,
          ...rest,
          ...((before ? before.theirs : isTheirs(entry)) ? { theirs: true } : {}),
        },
      ];
    };
    if (asked)
      return asked.flatMap((before) => (before._tag === "queue" ? fact(before.id, before) : []));
    const entries = mine
      .filter(({ one }) => !one.left && !one.landed)
      .flatMap(({ one }) => entryOf(one, owed) ?? []);
    return [...new Set(entries)].flatMap((entry) => fact(entry));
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

/** Each delivery that followed something into the queue and has no last row, though its job is over. */
export function leftOpen(tx: Reads, prefix?: Prefix) {
  const { open, owed } = queueOf(tx, prefix);
  return [...open].flatMap((one) => {
    const { at, change, commit, own } = one;
    if (change === undefined || !commit || !isGone(tx, prefix, at)) return [];
    const why = one.leaving ? "leaving" : own && owed.has(own) ? "owed" : "look";
    return [{ at, change, commit, entry: entryOf(one, owed), why } as const];
  });
}
