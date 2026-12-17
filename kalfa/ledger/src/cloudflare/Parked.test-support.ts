// What the parked-wait laws share (ticket 2089): the parks of (a) and the writes of (b) the plan draws, the app's admission they write through, a Ledger
// object on a stand-in storage, and a model of the rows a Ledger object keeps for its parked waits. Each law applies, to each value it draws, one value
// made for every class, so every class is reached in every run.
import { Arbitrary, Array as Arr, Context, Effect, Layer, Result, type Scope } from "effect";
import { TestClock } from "effect/testing";

import { Revision } from "../Entry.ts";
import { EntryId } from "../EntryId.ts";
import type { StorageFailed } from "../Errors.ts";
import { between } from "../Ledger.test-support.ts";
import { Ledger } from "../Ledger.ts";
import type { LedgerAdmission } from "../LedgerAdmission.ts";
import { defaults } from "../Settings.ts";
import * as LedgerObject from "./LedgerObject.ts";
import { ParkedWaits, type Waited } from "./Parked.ts";
import { objectServices, type StandIn } from "./Storage.test-support.ts";
import type { Wake, Waker } from "./Waker.ts";

/** What an arbitrary draws. */
type Drawn<A> = A extends Arbitrary.Arbitrary<infer B> ? B : never;

/** The readers of (a). */
export const READERS = ["program-1", "program-2", "runner-3"] as const;

/** The streams of (a): a name and a longer name that starts with it, so a stream compare reaches `=`, and the stream an admission charges into. */
export const POOL = ["a/b", "a/bc", "q/c/x"] as const;

/** A stream no park is on. */
export const OUTSIDE = "z/out";

/** The stream whose appends the admission charges into `q/<stream>`, a parked stream of the pool. */
const CHARGED = "c/x";

/** The stream the admission refuses. */
const REFUSED = "r/x";

/** The entry a law sends under an id. */
const entryOf = (id: string) => ({ type: "T", body: { id } });

/** The app's admission: charges every entry of a stream under `c/` into `q/<stream>`, and refuses every entry of a stream under `r/`. */
class Gate extends Context.Service<Gate, LedgerAdmission>()(
  "@kalfa/ledger/cloudflare/Parked.test-support/Gate",
) {}

const gateLayer = Layer.succeed(
  Gate,
  Gate.of({
    admit: (entry, tx) => {
      if (entry.stream.startsWith("r/")) {
        return Result.fail("no entry here");
      }

      if (!entry.stream.startsWith("c/")) {
        return Result.void;
      }

      const into = `q/${entry.stream}`;
      const charged = tx.append(into, EntryId.make(`charge-${tx.head(into).revision + 1}`), {
        type: "Charged",
        body: {},
      });

      return Result.isFailure(charged) ? Result.fail("the charge was refused") : Result.void;
    },
  }),
);

/** A Ledger object on `standIn`, with the admission, and the app's Waker `waker` (the stand-in's own, which records, when none is given). */
export const objectOn = (
  standIn: StandIn,
  waker?: Layer.Layer<Waker>,
): Effect.Effect<
  {
    readonly ledger: Ledger["Service"];
    readonly parked: ParkedWaits["Service"];
    readonly calls: LedgerObject.Calls;
  },
  StorageFailed,
  Scope.Scope
> =>
  Effect.gen(function* () {
    const built = yield* Layer.build(
      LedgerObject.layer(standIn.state, defaults, [Gate]).pipe(
        Layer.provide(gateLayer),
        Layer.provide(objectServices(standIn, waker)),
      ),
    );

    return {
      ledger: Context.get(built, Ledger),
      parked: Context.get(built, ParkedWaits),
      calls: yield* LedgerObject.serve.pipe(Effect.provideContext(built)),
    };
  });

/** How far past a stream's head a park's `after` is: one below it (or at it when the head is 0), at it, one past it, two past it. */
const OFFSETS = [-1, 0, 1, 2] as const;

/** What (a) draws: the entries each stream of the pool holds first, and the parks. */
export const parksTexture = Arbitrary.all({
  history: Arbitrary.array(between(0, 4), { minLength: POOL.length, maxLength: POOL.length }),
  parks: Arbitrary.array(
    Arbitrary.all({
      reader: between(0, READERS.length - 1),
      stream: between(0, POOL.length - 1),
      offset: between(0, 3),
    }),
    { minLength: 1, maxLength: 6 },
  ),
});

export type ParksTexture = Drawn<typeof parksTexture>;

/** One park of (a), its `after` read against the head when it is made. */
interface Park {
  readonly reader: string;
  readonly stream: string;
  readonly after: (head: number) => number;
}

export const parksOf = (texture: ParksTexture): ReadonlyArray<Park> =>
  texture.parks.map((park) => ({
    reader: Arr.getUnsafe(READERS, park.reader),
    stream: Arr.getUnsafe(POOL, park.stream),
    after: (head) => Math.max(0, head + Arr.getUnsafe(OFFSETS, park.offset)),
  }));

/** Appends each pool stream's history: `h-<n>` entries, and one seed entry outside the pool a resend sends again. */
export const playHistory = (ledger: Ledger["Service"], texture: ParksTexture) =>
  Effect.gen(function* () {
    for (const [at, count] of texture.history.entries()) {
      const stream = Arr.getUnsafe(POOL, at);

      for (let n = 1; n <= count; n += 1) {
        yield* ledger.append(stream, EntryId.make(`h-${n}`), entryOf(`h-${n}`));
      }
    }

    yield* ledger.append(OUTSIDE, EntryId.make("seed"), entryOf("seed"));
  });

/** The head of every stream the stand-in holds, read past the platform. */
export const headsIn = (standIn: StandIn): ReadonlyMap<string, number> => {
  const heads = new Map<string, number>();

  for (const row of standIn.rows()) {
    const stream = String(row["stream"]);

    heads.set(stream, Math.max(heads.get(stream) ?? 0, Number(row["revision"])));
  }

  return heads;
};

/** The rows a Ledger object must keep for its parked waits: one per reader and stream, with the lower `after`. */
export class Model {
  private readonly rows = new Map<
    string,
    { readonly reader: string; readonly stream: string; readonly after: number }
  >();

  /** What a park must answer with this head, and the row it leaves. */
  park(reader: string, stream: string, after: number, head: number): Waited {
    if (head > after) {
      return { _tag: "Ready", revision: Revision.make(head) };
    }

    const key = `${reader}\u0000${stream}`;
    const before = this.rows.get(key);

    this.rows.set(key, {
      reader,
      stream,
      after: before === undefined ? after : Math.min(before.after, after),
    });

    return { _tag: "Parked" };
  }

  /** The wakes the heads now make, each row whose stream grew past its `after`, taken out. */
  woken(heads: ReadonlyMap<string, number>): ReadonlyArray<Wake> {
    const due = [...this.rows.entries()].filter(
      ([, row]) => (heads.get(row.stream) ?? 0) > row.after,
    );

    for (const [key] of due) {
      this.rows.delete(key);
    }

    return due.map(([, row]) => ({
      reader: row.reader,
      stream: row.stream,
      revision: Revision.make(heads.get(row.stream) ?? 0),
    }));
  }

  /** The rows, as the stand-in reads them. */
  held(): ReadonlyArray<{
    readonly reader: string;
    readonly stream: string;
    readonly after: number;
  }> {
    return sortedRows([...this.rows.values()]);
  }
}

/** Rows or wakes in one order, by reader then stream, so two lists compare. */
export const sortedRows = <A extends { readonly reader: unknown; readonly stream: unknown }>(
  rows: ReadonlyArray<A>,
): ReadonlyArray<A> =>
  rows.toSorted((left, right) =>
    `${String(left.reader)} ${String(left.stream)}`.localeCompare(
      `${String(right.reader)} ${String(right.stream)}`,
    ),
  );

/** The parked rows the stand-in holds, as plain records. */
export const parkedIn = (standIn: StandIn) =>
  sortedRows(
    standIn.parked().map((row) => ({
      reader: String(row["reader"]),
      stream: String(row["stream"]),
      after: Number(row["after"]),
    })),
  );

/** Waits on the live clock until every piece of work the stand-in handed `waitUntil` has settled. */
export const backgroundDone = (standIn: StandIn): Effect.Effect<void> =>
  Effect.promise(() => standIn.background());

/** Lets every other fiber and promise run on the live clock until `done` holds, at most `within` milliseconds; answers whether it held. */
export const settled = (done: () => boolean, within = 2_000): Effect.Effect<boolean> =>
  TestClock.withLive(
    Effect.gen(function* () {
      for (let waited = 0; waited < within && !done(); waited += 5) {
        yield* Effect.sleep("5 millis");
      }

      return done();
    }),
  );

/** The writes of (b), each past every check before the one that says whether it kept an entry past a parked `after`. */
export const WRITES = [
  "a plain append",
  "an append outside the pool",
  "a resend",
  "an IdReused",
  "a RevisionConflict",
  "an append the admission refuses",
  "an append the admission charges into a parked stream",
  "a transaction that returns",
  "a transaction that throws",
] as const;

type Write = (typeof WRITES)[number];

/** What (b) draws: 1 to 6 writes, each a class, a stream of the pool and a size; every class follows them once. */
export const writesTexture = Arbitrary.array(
  Arbitrary.all({
    kind: between(0, WRITES.length - 1),
    stream: between(0, POOL.length - 1),
    size: between(1, 3),
  }),
  { minLength: 1, maxLength: 6 },
);

/** One write of (b), with an id of its own. */
interface OneWrite {
  readonly kind: Write;
  readonly stream: number;
  readonly size: number;
  readonly n: number;
}

/** The writes of a run: the drawn ones, then every class once, each with its own number. */
export const writesOf = (drawn: Drawn<typeof writesTexture>): ReadonlyArray<OneWrite> =>
  [
    ...drawn.map((each) => ({
      kind: Arr.getUnsafe(WRITES, each.kind),
      stream: each.stream,
      size: each.size,
    })),
    ...WRITES.map((kind, at) => ({ kind, stream: at % POOL.length, size: 1 + (at % 3) })),
  ].map((each, n) => ({ ...each, n }));

/** Runs one write of (b), to its end. */
export const write = (
  ledger: Ledger["Service"],
  each: OneWrite,
): Effect.Effect<unknown, unknown> => {
  const stream = Arr.getUnsafe(POOL, each.stream);
  const id = `w-${each.n}`;
  const steps = Arr.range(0, each.size - 1).map((at) => ({
    stream: Arr.getUnsafe(POOL, (each.stream + at) % POOL.length),
    id: EntryId.make(`${id}-${at}`),
  }));

  switch (each.kind) {
    case "a plain append":
      return ledger.append(stream, EntryId.make(id), entryOf(id));
    case "an append outside the pool":
      return ledger.append(OUTSIDE, EntryId.make(id), entryOf(id));
    case "a resend":
      return ledger.append(OUTSIDE, EntryId.make("seed"), entryOf("seed"));
    case "an IdReused":
      return ledger.append(OUTSIDE, EntryId.make("seed"), { type: "T", body: { other: each.n } });
    case "a RevisionConflict":
      return ledger.append(stream, EntryId.make(id), entryOf(id), {
        expectedRevision: Revision.make(999),
      });
    case "an append the admission refuses":
      return ledger.append(REFUSED, EntryId.make(id), entryOf(id));
    case "an append the admission charges into a parked stream":
      return ledger.append(CHARGED, EntryId.make(id), entryOf(id));
    case "a transaction that returns":
      return ledger.transaction((tx) => {
        for (const step of steps) {
          tx.append(step.stream, step.id, entryOf(step.id));
        }

        return steps.length;
      });
    case "a transaction that throws":
      return ledger.transaction((tx) => {
        for (const step of steps) {
          tx.append(step.stream, step.id, entryOf(step.id));
        }

        throw new Error("the step threw");
      });
  }
};
