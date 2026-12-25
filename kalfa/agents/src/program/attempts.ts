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
import { Effect, Equal, Option, Result, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { bad, type Claim, idOf, type Over, rowsOf, stream, write } from "../ledger/history.ts";
import { type Ended, SessionId, TurnId, type Update } from "../values.ts";
import { type Binding, Dispatch, key, type Origin } from "./work.ts";

const Uuid = Schema.String.check(Schema.isUUID(4));
// A harness names the currency. Anything longer than a short code is no currency.
const Currency = Schema.NonEmptyString.check(Schema.isMaxLength(32));
export const Cost = Schema.Struct({ amount: Schema.Finite, currency: Currency });
export type Cost = typeof Cost.Type;

/** Session totals the harness said that no turn cost can be worked out from: the newest of each kind. */
const Seen = Schema.Struct({
  lowerTotal: Schema.optionalKey(Cost),
  otherCurrency: Schema.optionalKey(Cost),
  unreadable: Schema.optionalKey(Schema.Literal(true)),
});
/** What one turn is known to have cost. Null says nobody knows. */
const Paid = Schema.Struct({ cost: Schema.NullOr(Cost), seen: Schema.optionalKey(Seen) });
export type Paid = typeof Paid.Type;
export const paidOf = ({ cost, seen }: Paid): Paid => ({ cost, ...(seen ? { seen } : {}) });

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
  ...Paid.fields,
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
/** Costs of turns that still run. They are apart because a row in `costs` says its turn is over. */
const spending = "agents/spending";
/** Turns whose session holds every update. A turn with no row here lost one, or is from a worker
 * that did not say. */
const wholes = "agents/whole";

const zero = Revision.make(0);
const strict = { onExcessProperty: "error" } as const;
// A refusal thrown inside a step keeps none of its rows.
const put = (tx: Transaction, name: string, id: EntryId, type: string, body: Entry["body"]) => {
  const placed = tx.append(name, id, { type, body });
  if (Result.isFailure(placed)) throw placed.failure;
};
export const every = (tx: Transaction, name: string, from = zero) => {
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
  // The id alone says an attempt was taken back, whatever its row holds.
  const ids = new Set(rows.map((r) => r.id));
  return rows.flatMap((row) => {
    if (row.type !== "ready" || ids.has(retiredId(row.id))) return [];
    // Nobody can use an attempt that cannot be read, so its turn gets another one.
    const body = Schema.decodeUnknownOption(Ready)(row.body);
    if (Option.isNone(body)) return [];
    if (has(tx, dispatches, EntryId.make(body.value.reference))) return [];
    return [{ id: row.id.toString(), ...body.value }];
  });
};
const toldId = (attempt: string, what: typeof Told.Type.what, count: number) =>
  child(EntryName.make(what + "-" + count), EntryId.make(attempt));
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
  readonly start: Origin["start"];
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
      const read = Schema.decodeUnknownOption(Life)(row.body);
      // Nobody can say who is newest then, so nobody starts anything.
      if (Option.isNone(read)) throw bad("unreadable row " + row.stream + "#" + row.id);
      const other = read.value;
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

  /**
   * One ready attempt per turn, and only from the newest life. With `moves` one that was made for another session is taken back: a trial
   * closes a session while its question waits, and what is told of a turn is read from the session of its attempt.
   */
  const save = Effect.fnUntraced(function* (b: Binding, session: SessionId, moves = false) {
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
      const moved = moves && ready?.life === life && ready.session !== session;
      if (moved) retire(tx, ready.id);
      else if (ready) return ready.life === life ? { id: ready.id } : "older";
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
      // Taken back. Only the newest life gets another one from save.
      if (!open(tx).some((a) => a.id === attempt)) return "moved";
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

  /** Remember a cancel, whatever the turn is doing. A ready attempt is taken back with it. The
   * reference is the canceling job's own turn: a turn id alone does not say whose turn it is. */
  const cancel = Effect.fnUntraced(function* (
    origin: Origin,
    turn: TurnId,
    reference: string | undefined,
  ) {
    const id = yield* cancelId(origin, turn);
    yield* step((tx) => {
      if (has(tx, cancels, id)) return;
      put(tx, cancels, id, "cancel", {});
      const ready = open(tx).find((a) => a.reference === reference);
      if (ready) retire(tx, ready.id);
    });
  });
  const stopped = (start: Origin["start"]) => step((tx) => has(tx, stops, EntryId.make(start)));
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
  /** The rows of one turn in one list, oldest first, and the newest cost a reader can use. */
  const paidIn = (tx: Transaction, list: typeof costs | typeof spending, parent: EntryId) => {
    let paid: Paid = { cost: null };
    for (let count = 0; ; count++) {
      const id = child(EntryName.make("cost-" + count), parent);
      const row = tx.get(list, id);
      if (Option.isNone(row)) return { paid, count, id };
      // One nobody can read takes nothing from the ones before it.
      const body = Schema.decodeUnknownOption(Spent)(row.value.body);
      if (Option.isSome(body)) paid = paidOf(body.value);
    }
  };
  /** Save what a turn is known to have cost by now. The turn may be over by the time this is
   * written, whoever ended it, and then this is a later cost of it. `now` is asked inside the
   * write, so an older amount never lands on a newer one. */
  const spend = Effect.fnUntraced(function* (session: SessionId, turn: TurnId, now: () => Paid) {
    const rows = yield* rowsOf(turn);
    const parent = yield* idOf(session, turn);
    yield* step((tx) => {
      const list = rows.over.some((o) => has(tx, stream(session), o)) ? costs : spending;
      const last = paidIn(tx, list, parent);
      const paid = now();
      if (Equal.equals(paid, last.paid)) return;
      const body = Spent.make({ session, turn, ...paid, count: last.count });
      put(tx, list, last.id, list === costs ? "cost" : "spending", body);
    });
  });
  /** Save how a turn ended, with its cost. The first ending is the one that counts. A cost of
   * "saved" takes the last one a worker saved while the turn ran. `whole` says that no update was
   * left out, and is saved in the same write, so no crash can come between the two. */
  const end = Effect.fnUntraced(function* (
    session: SessionId,
    body: Ended | Over,
    now: (() => Paid) | "saved" | undefined,
    whole = false,
  ) {
    const { turn } = body;
    const rows = yield* rowsOf(turn);
    const parent = yield* idOf(session, turn);
    const { id, entry } = rows.end(body);
    yield* step((tx) => {
      if (rows.over.some((o) => has(tx, stream(session), o))) return;
      put(tx, stream(session), id, entry.type, entry.body);
      // A row nobody wrote here takes this place away, and costs the turn nothing else.
      if (whole && !has(tx, wholes, parent)) put(tx, wholes, parent, "whole", {});
      if (!now) return;
      const paid = now === "saved" ? paidIn(tx, spending, parent).paid : now();
      const { id: first } = paidIn(tx, costs, parent);
      put(tx, costs, first, "cost", Spent.make({ session, turn, ...paid, count: 0 }));
    });
  });

  const whole = Effect.fnUntraced(function* (session: SessionId, turn: TurnId) {
    const id = yield* idOf(session, turn);
    return yield* step((tx) => Option.exists(tx.get(wholes, id), (row) => row.type === "whole"));
  });

  const tell = (attempt: string, what: typeof Told.Type.what, count = 0) =>
    step((tx) =>
      put(tx, told, toldId(attempt, what, count), "told", Told.make({ attempt, what, count })),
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
    // A row nobody can read is left out and told. The ids still say which turn is claimed or closed.
    const unread: string[] = [];
    const each = <S extends Schema.ConstraintDecoder<unknown>>(
      schema: S,
      rows: readonly Entry[],
      use: (body: S["Type"], id: string) => void,
      lost?: (id: string) => void,
    ) => {
      for (const row of rows) {
        const id = row.id.toString();
        const body = Schema.decodeUnknownOption(schema)(row.body, strict);
        if (Option.isSome(body)) use(body.value, id);
        else {
          unread.push(row.stream + "#" + id);
          lost?.(id);
        }
      }
    };
    const claims = new Map<string, string | undefined>();
    each(
      Dispatch,
      raw.dispatches,
      (row) => claims.set(row.reference, row.attempt),
      (id) => claims.set(id, undefined),
    );
    const closed = new Set<string>();
    each(
      Closed,
      raw.closings,
      (row) => closed.add(row.reference),
      (id) => closed.add(id),
    );
    const stopped = new Set<string>();
    each(
      Stopped,
      raw.stops,
      (row) => stopped.add(row.start),
      (id) => stopped.add(id),
    );
    // The row is written once the project has the report, so its id alone proves that.
    const ids = new Set(raw.told.map((row) => row.id));
    each(Told, raw.told, () => {});
    const heard = (attempt: string, what: typeof Told.Type.what, count = 0) =>
      ids.has(toldId(attempt, what, count));
    const spent = new Map<string, typeof Spent.Type>();
    each(Spent, raw.costs, (body) => {
      const id = JSON.stringify([body.session, body.turn]);
      if (body.count >= (spent.get(id)?.count ?? 0)) spent.set(id, body);
    });
    // Only the last attempt of a turn stands for it. The ones before it started nothing.
    const last = new Map<string, Attempt & { readonly state: "claimed" | "refused" | "open" }>();
    each(Ready, raw.attempts, ({ reference, turn, session, start }, id) => {
      const state = claims.has(reference)
        ? "claimed"
        : closed.has(reference) || stopped.has(start)
          ? "refused"
          : "open";
      if (claims.get(reference) !== undefined && claims.get(reference) !== id) return;
      last.set(reference, { id, reference, turn, session, start, state });
    });
    const cost = ({ session, turn }: Attempt) => spent.get(JSON.stringify([session, turn]));
    /** An ending the project does not have yet, or a cost saved with it. */
    const owed = (a: Attempt) => {
      // A later cost can go out in place of the first one, so any of them will do.
      const sent = Array.from({ length: (cost(a)?.count ?? -1) + 1 }, (_, count) =>
        heard(a.id, "cost", count),
      );
      return !heard(a.id, "end") || (sent.length > 0 && !sent.includes(true));
    };
    return {
      newest: raw.newest,
      seen: raw.seen,
      unread,
      attempts: last,
      told: heard,
      cost,
      /** Whether the project knows all a step may hear about this turn. */
      knows: (reference: string) => {
        const a = last.get(reference);
        return a ? !owed(a) : claims.get(reference) === undefined;
      },
      /** Whether an ended turn of this start still has something to tell the project. */
      owes: (start: Origin["start"], unreadable: ReadonlySet<string>) =>
        Array.from(last.values()).some(
          (a) => a.start === start && cost(a) && owed(a) && !unreadable.has(a.id),
        ),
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
    stopped,
    update,
    spend,
    end,
    whole,
    tell,
    view,
  };
};
