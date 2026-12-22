import {
  child,
  type Entry,
  EntryId,
  EntryName,
  type Ledger,
  Revision,
  type Step,
  type Transaction,
} from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Effect, Option, Result, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { bad, type Claim, idOf, type Over, rowsOf, stream, write } from "../ledger/history.ts";
import { type Ended, SessionId, TurnId, type Update } from "../values.ts";
import { type Binding, Dispatch, key, type Origin } from "./work.ts";

const Uuid = Schema.String.check(Schema.isUUID(4));
export const Cost = Schema.Struct({ amount: Schema.Finite, currency: Schema.NonEmptyString });
export type Cost = typeof Cost.Type;

const Ready = Schema.Struct({
  reference: Uuid,
  turn: TurnId,
  session: SessionId,
  start: Process.Id,
  life: Uuid,
});
const Retired = Schema.Struct({ attempt: Uuid });
const Spent = Schema.Struct({
  session: SessionId,
  turn: TurnId,
  cost: Schema.NullOr(Cost),
  count: Schema.Natural,
});
const Told = Schema.Struct({
  attempt: Uuid,
  what: Schema.Literals(["end", "unknown", "cost"]),
  count: Schema.Natural,
});
/** When the worker was made, in milliseconds, and the last life it could see then. Null when storage
 * was away. */
const Life = Schema.Struct({ made: Schema.Finite, seen: Schema.NullOr(Revision) });
const Closed = Schema.Struct({ reference: Uuid });
const Stopped = Schema.Struct({ start: Process.Id });

const lives = "agents/lives";
const attempts = "agents/attempts";
const dispatches = "agents/dispatch";
const closings = "agents/closings";
const stops = "agents/stops";
const cancels = "agents/cancels";
const told = "agents/told";
export const costs = "agents/costs";

const zero = Revision.make(0);
const strict = { onExcessProperty: "error" } as const;
const decode = <S extends Schema.ConstraintDecoder<unknown>>(schema: S, value: unknown) =>
  Schema.decodeUnknownEffect(schema)(value, strict).pipe(Effect.mapError(bad));
// A refusal thrown inside a step keeps none of its rows.
const put = (tx: Transaction, name: string, id: EntryId, type: string, body: Entry["body"]) => {
  const placed = tx.append(name, id, { type, body });
  if (Result.isFailure(placed)) throw placed.failure;
};
const every = (tx: Transaction, name: string, from = zero) => {
  const rows: Entry[] = [];
  for (let after = Option.some(from); Option.isSome(after);) {
    const page = tx.read(name, after.value);
    rows.push(...page.entries);
    after = page.next;
  }
  return rows;
};
const has = (tx: Transaction, name: string, id: EntryId) => Option.isSome(tx.get(name, id));
const retiredId = (attempt: string) => child(EntryName.make("retired"), EntryId.make(attempt));
/** Attempts nobody has taken back or used, oldest first. */
const open = (tx: Transaction) => {
  const rows = every(tx, attempts);
  const over = new Set(rows.filter((r) => r.type === "retired").map((r) => r.id));
  return rows.flatMap((row) => {
    if (row.type !== "ready" || over.has(retiredId(row.id))) return [];
    const body = Schema.decodeUnknownSync(Ready)(row.body);
    if (has(tx, dispatches, EntryId.make(body.reference))) return [];
    return [{ id: row.id.toString(), ...body }];
  });
};
const retire = (tx: Transaction, attempt: string) =>
  put(tx, attempts, retiredId(attempt), "retired", Retired.make({ attempt }));

let last = 0;
/** The time, but never the same twice in one process, and never one that runs backwards there. */
const stamp = (now: number) => (last = Math.max(last + 1, now));

type Rows = Effect.Success<ReturnType<typeof rowsOf>>;
export interface Attempt {
  readonly id: string;
  readonly reference: string;
  readonly turn: TurnId;
  readonly session: SessionId;
}

/** The Mac's own rows about attempts. Each step below reads and writes in one Ledger transaction. */
export const store = (book: Ledger["Service"], now: number) => {
  const life = SecureRandom.uuidV4Unsafe();
  const made = stamp(now);
  let born = false;
  /** Every life up to here began before this worker was made. Absent when storage was away then. */
  let before: Revision | undefined;
  let passed = false;
  const step = <A>(run: Step<A>) => write(book.transaction(run));
  const cancelId = (origin: Origin, turn: TurnId) => idOf(key(origin), turn);
  /** Whether a worker made after this one has begun. When one began says nothing: a worker made
   * earlier can begin later. What each had seen comes first, and the clock only settles the rest,
   * so any two workers agree on which of them is newer. */
  const newer = (tx: Transaction) => {
    // A life this worker saw is older. That holds even for one that could not see any itself.
    const rows = every(tx, lives, before);
    const mine = rows.find((row) => row.id === life)?.revision;
    return rows.some((row) => {
      const other = Schema.decodeUnknownSync(Life)(row.body);
      if (other.seen !== null) {
        if (mine !== undefined && other.seen >= mine) return true;
        if (before !== undefined && other.seen !== before) return other.seen > before;
      }
      return other.made > made || (other.made === made && row.id > life);
    });
  };
  const newest = (tx: Transaction) => born && !newer(tx);

  /** Read once, as the worker is made. It writes nothing yet: a worker without a turn leaves no row. */
  const look = Effect.gen(function* () {
    const at = yield* step((tx) => ({
      life: tx.head(lives).revision,
      cost: tx.head(costs).revision,
    }));
    before = at.life;
    return at.cost;
  });
  /** Become the newest life and take back what an older one was still asking for. A worker does this
   * before its first turn, not when it is made: until then the older one still answers. */
  const begin = Effect.gen(function* () {
    if (born || passed) return;
    passed = yield* step((tx) => {
      if (newer(tx)) return true;
      put(tx, lives, EntryId.make(life), "life", Life.make({ made, seen: before ?? null }));
      for (const attempt of open(tx)) retire(tx, attempt.id);
      return false;
    });
    born = !passed;
  });

  /** One ready attempt per turn, and only from the newest life. */
  const save = Effect.fnUntraced(function* (b: Binding, session: SessionId) {
    const cancel = yield* cancelId(b, b.turn);
    const id = SecureRandom.uuidV4Unsafe();
    const reference = EntryId.make(b.reference);
    return yield* step((tx) => {
      if (!newest(tx)) return "older";
      if (
        has(tx, cancels, cancel) ||
        has(tx, closings, reference) ||
        has(tx, stops, EntryId.make(b.start))
      )
        return "closed";
      if (has(tx, dispatches, reference)) return "moved";
      const ready = open(tx).find((a) => a.reference === b.reference);
      if (ready) return ready.life === life ? { id: ready.id } : "older";
      const { turn, start } = b;
      const body = Ready.make({ reference: b.reference, turn, session, start, life });
      put(tx, attempts, EntryId.make(id), "ready", body);
      return { id };
    });
  });

  /** The claim, the dispatch and the attachment are one write, so a turn starts at most once. */
  const claim = Effect.fnUntraced(function* (
    b: Binding,
    attempt: string,
    session: SessionId,
    revision: Revision,
    rows: Rows,
    body: Claim,
  ) {
    const cancel = yield* cancelId(b, b.turn);
    const reference = EntryId.make(b.reference);
    return yield* step((tx) => {
      if (
        has(tx, cancels, cancel) ||
        has(tx, closings, reference) ||
        has(tx, stops, EntryId.make(b.start))
      )
        return "closed";
      if (!open(tx).some((a) => a.id === attempt)) return "older";
      if (tx.head(stream(session)).revision !== revision) return "moved";
      const { id, entry } = rows.claim(body);
      put(tx, stream(session), id, entry.type, entry.body);
      put(
        tx,
        dispatches,
        reference,
        "dispatch",
        Dispatch.make({ reference: b.reference, attempt }),
      );
      put(tx, "agents/sessions", reference, "attached", { session, work: b.work });
      return "claimed";
    });
  });

  /** Refuse a turn for good. It answers false when the turn was claimed, or is a newer life's now. */
  const close = (b: Binding) =>
    step((tx) => {
      const reference = EntryId.make(b.reference);
      if (!newest(tx) || has(tx, dispatches, reference)) return false;
      if (has(tx, closings, reference)) return true;
      const ready = open(tx).find((a) => a.reference === b.reference);
      if (ready) retire(tx, ready.id);
      put(tx, closings, reference, "closed", Closed.make({ reference: b.reference }));
      return true;
    });
  const closed = (b: Binding) =>
    Effect.flatMap(cancelId(b, b.turn), (cancel) =>
      step(
        (tx) =>
          has(tx, closings, EntryId.make(b.reference)) ||
          (has(tx, cancels, cancel) && !has(tx, dispatches, EntryId.make(b.reference))),
      ),
    );

  /** Remember a cancel, whatever the turn is doing. A ready attempt is taken back with it. */
  const cancel = Effect.fnUntraced(function* (origin: Origin, turn: TurnId) {
    const id = yield* cancelId(origin, turn);
    yield* step((tx) => {
      if (has(tx, cancels, id)) return;
      put(tx, cancels, id, "cancel", {});
      const ready = open(tx).find((a) => a.turn === turn && a.start === origin.start);
      if (ready) retire(tx, ready.id);
    });
  });
  /** No attempt and no claim of this start can follow. */
  const stop = (start: Origin["start"]) =>
    step((tx) => {
      const id = EntryId.make(start);
      if (has(tx, stops, id)) return;
      put(tx, stops, id, "stopped", Stopped.make({ start }));
      for (const attempt of open(tx)) if (attempt.start === start) retire(tx, attempt.id);
    });

  /** Save one update of a turn that is still open. */
  const update = Effect.fnUntraced(function* (
    session: SessionId,
    rows: Rows,
    index: number,
    item: Update,
  ) {
    const row = rows.update(index, item);
    if (Result.isFailure(row)) return yield* bad(row.failure);
    const { id, entry } = row.success;
    yield* step((tx) => {
      if (!rows.over.some((o) => has(tx, stream(session), o)))
        put(tx, stream(session), id, entry.type, entry.body);
    });
  });
  const spend = (tx: Transaction, parent: EntryId, body: typeof Spent.Type) =>
    put(tx, costs, child(EntryName.make("cost-" + body.count), parent), "cost", body);
  /** Save how a turn ended, with its cost. The first ending is the one that counts. */
  const end = Effect.fnUntraced(function* (
    session: SessionId,
    body: Ended | Over,
    cost: Cost | null | undefined,
  ) {
    const { turn } = body;
    const rows = yield* rowsOf(turn);
    const spent = yield* idOf(session, turn);
    const { id, entry } = rows.end(body);
    yield* step((tx) => {
      if (rows.over.some((o) => has(tx, stream(session), o))) return;
      put(tx, stream(session), id, entry.type, entry.body);
      if (cost !== undefined) spend(tx, spent, Spent.make({ session, turn, cost, count: 0 }));
    });
  });
  /** A better cost for a turn that already has one. */
  const again = Effect.fnUntraced(function* (body: typeof Spent.Type) {
    const spent = yield* idOf(body.session, body.turn);
    yield* step((tx) => spend(tx, spent, Spent.make(body)));
  });

  const tell = (attempt: string, what: typeof Told.Type.what, count = 0) =>
    step((tx) =>
      put(
        tx,
        told,
        child(EntryName.make(what + "-" + count), EntryId.make(attempt)),
        "told",
        Told.make({ attempt, what, count }),
      ),
    );

  /** Everything a report needs, as it stood at one moment. */
  const view = Effect.gen(function* () {
    const raw = yield* step((tx) => ({
      newest: newest(tx),
      attempts: every(tx, attempts).filter((r) => r.type === "ready"),
      dispatches: every(tx, dispatches),
      closings: every(tx, closings),
      stops: every(tx, stops),
      told: every(tx, told),
      costs: every(tx, costs),
      seen: tx.head(costs).revision,
    }));
    const claims = new Map<string, string | undefined>();
    for (const row of raw.dispatches) {
      const { reference, attempt } = yield* decode(Dispatch, row.body);
      claims.set(reference, attempt);
    }
    const closed = new Set<string>();
    for (const row of raw.closings) closed.add((yield* decode(Closed, row.body)).reference);
    const stopped = new Set<string>();
    for (const row of raw.stops) stopped.add((yield* decode(Stopped, row.body)).start);
    const heard = new Map<string, Partial<Record<typeof Told.Type.what, number>>>();
    for (const row of raw.told) {
      const { attempt, what, count } = yield* decode(Told, row.body);
      const known = heard.get(attempt) ?? {};
      heard.set(attempt, { ...known, [what]: Math.max(count, known[what] ?? 0) });
    }
    const spent = new Map<string, typeof Spent.Type>();
    for (const row of raw.costs) {
      const body = yield* decode(Spent, row.body);
      const id = JSON.stringify([body.session, body.turn]);
      if (body.count >= (spent.get(id)?.count ?? 0)) spent.set(id, body);
    }
    // Only the last attempt of a turn stands for it. The ones before it started nothing.
    const last = new Map<string, Attempt & { readonly state: "claimed" | "refused" | "open" }>();
    for (const row of raw.attempts) {
      const { reference, turn, session, start } = yield* decode(Ready, row.body);
      const id = row.id.toString();
      const state = claims.has(reference)
        ? "claimed"
        : closed.has(reference) || stopped.has(start)
          ? "refused"
          : "open";
      if (claims.get(reference) !== undefined && claims.get(reference) !== id) continue;
      last.set(reference, { id, reference, turn, session, state });
    }
    return {
      newest: raw.newest,
      seen: raw.seen,
      attempts: last,
      told: (attempt: string) => heard.get(attempt) ?? {},
      cost: ({ session, turn }: Attempt) => spent.get(JSON.stringify([session, turn])),
    };
  });
  return {
    look,
    begin,
    /** Whether this worker has begun, or never will. */
    begun: () => born || passed,
    save,
    claim,
    close,
    closed,
    cancel,
    stop,
    update,
    end,
    again,
    tell,
    view,
  };
};
