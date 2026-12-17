// What the wait laws share (W1 to W5, T12 and S4): the histories they draw, the waits started on them, the appends that must answer a wait and those that
// must not, and an append, a read and a wait sent to a RemoteLedger past the types. Each law applies, to each value it draws, one value made for every class
// the plan names, so every class is reached in every run. No law here waits on real time, and none passes or fails on a count of yields: a wait that must
// not have answered is looked at after the other fibers had their turn, and a wait that must answer is joined.
import { Arbitrary, Array as Arr, Effect, Exit, type Fiber, Stream } from "effect";

import type * as Entry from "./Entry.ts";
import type * as Errors from "./Errors.ts";
import { between, type SentEntry, shapeTexture } from "./Ledger.test-support.ts";
import type * as Ledger from "./Ledger.ts";

/** The calls a client reaches over a connection: what every law of this file runs on. */
export type Remote = Ledger.RemoteLedger["Service"];

/** What an arbitrary draws. */
type Drawn<A> = A extends Arbitrary.Arbitrary<infer B> ? B : never;

// ---- the calls, sent past the types

/** A call of `append` as a caller from JavaScript may write it. */
interface RawAppend {
  readonly stream: unknown;
  readonly id: unknown;
  readonly entry: unknown;
  readonly options?: unknown;
}

/** An append sent as written, past the types. A throw before the Effect exists is a defect of the Effect. */
export const appendRaw = (
  ledger: Remote,
  call: RawAppend,
): Effect.Effect<Entry.Placed, Errors.Refusal | Errors.Failure> =>
  Effect.suspend((): Effect.Effect<Entry.Placed, Errors.Refusal | Errors.Failure> =>
    Reflect.apply(
      ledger.append,
      ledger,
      call.options === undefined
        ? [call.stream, call.id, call.entry]
        : [call.stream, call.id, call.entry, call.options],
    ),
  );

/** An append of plain text and JSON: the ledger types the id and the revision, which a law has no reason to brand. */
export const put = (
  ledger: Remote,
  stream: string,
  id: string,
  entry: SentEntry,
  options?: { readonly expectedRevision: number },
): Effect.Effect<Entry.Placed, Errors.Refusal | Errors.Failure> =>
  appendRaw(ledger, { stream, id, entry, options });

/** A read run to its end, after a revision given as a plain number: the revisions it gave, oldest first. */
export const revisionsAfter = (
  ledger: Remote,
  stream: string,
  after: number,
): Effect.Effect<ReadonlyArray<number>, Errors.EmptyTypes | Errors.Failure> =>
  Stream.runCollect(
    Stream.unwrap(
      Effect.sync((): Stream.Stream<Entry.Entry, Errors.EmptyTypes | Errors.Failure> =>
        Reflect.apply(ledger.read, ledger, [stream, after]),
      ),
    ),
  ).pipe(Effect.map((entries) => entries.map((entry) => entry.revision)));

/** A wait sent as written, past the types: any stream and any `after`. A throw before the Effect exists is a defect of the Effect. */
export const waitRaw = (
  ledger: Remote,
  stream: unknown,
  after: unknown,
): Effect.Effect<number, Errors.Failure> =>
  Effect.suspend((): Effect.Effect<Entry.Revision, Errors.Failure> =>
    Reflect.apply(ledger.wait, ledger, [stream, after]),
  );

/** What a wait answered, and what its own read right after the answer gave of the stream above the revision before it. */
interface Answered {
  readonly revision: number;
  readonly read: ReadonlyArray<number>;
}

/** A wait, then at once the waiter's own read from the revision before its answer. */
export const waitAndRead = (
  ledger: Remote,
  stream: string,
  after: number,
): Effect.Effect<Answered, Errors.EmptyTypes | Errors.Failure> =>
  Effect.gen(function* () {
    const revision = yield* waitRaw(ledger, stream, after);
    const read = yield* revisionsAfter(ledger, stream, revision - 1);

    return { revision, read };
  });

/**
 * Gives every other fiber its turns before a law looks at a wait that must not have answered. A wait that answers wrongly is seen here; a right one is never
 * waited on this way, since a wait that must answer is joined.
 */
export const letOthersRun: Effect.Effect<void> = Effect.forEach(
  Arr.range(1, 20),
  () => Effect.yieldNow,
  {
    discard: true,
  },
);

/** What a fiber has ended with so far, as a failure prints it: `running` while it runs. */
export const ended = <A, E>(fiber: Fiber.Fiber<A, E>): string => {
  const exit = fiber.pollUnsafe();

  return exit === undefined
    ? "running"
    : Exit.match(exit, {
        onSuccess: (value) => `answered ${JSON.stringify(value)}`,
        onFailure: () => "failed",
      });
};

// ---- the streams and the history

/** The stream the wait laws wait on. */
export const WAITED = "ci/results";

/** The names near the waited one, for (c): one it starts with, two that start with it, and the same name in other letter case. */
export const NEAR: ReadonlyArray<string> = [
  "ci",
  "ci/results2",
  "ci/results/7",
  "CI/RESULTS",
  "ci/Results",
];

/** The other streams a history writes to, among them names that a path or a script would split or break. */
export const ELSEWHERE: ReadonlyArray<string> = ["ci/requests", "a", "log/é设😀", "z with space"];

/** Every stream a history writes to: the waited one first. */
export const WRITTEN: ReadonlyArray<string> = [WAITED, ...ELSEWHERE];

/** A stream no history writes to, for a wait at 0 on an empty stream (b). */
export const UNWRITTEN = "ci/never";

/** The limit the wait laws run under: small, so an entry past it is short to write (d), and roomy for every other entry. */
export const WAIT_LIMIT = 400;

/** What the wait laws draw once: how many streams a history writes, the history, how far past the head to wait, the waits of (e), the appends after them, and a leaf. */
export const waitTexture = Arbitrary.all({
  streams: between(2, 5),
  history: Arbitrary.array(between(0, 4), { minLength: 0, maxLength: 30 }),
  beyond: between(1, 3),
  afters: Arbitrary.array(between(0, 40), { minLength: 2, maxLength: 8 }),
  wanted: Arbitrary.array(between(0, 4), { minLength: 2, maxLength: 8 }),
  later: Arbitrary.array(between(0, 4), { minLength: 1, maxLength: 30 }),
  leaf: between(0, 1_000_000),
  shape: shapeTexture,
});

type WaitTexture = Drawn<typeof waitTexture>;

/** The entry a law sends under an id: its body is made from the id and the leaf, so a resend of the id sends the same entry. */
export const entryFor = (id: string, leaf: number): SentEntry => ({
  type: "T",
  body: { id, leaf },
});

/** One append of a history. */
interface Move {
  readonly stream: string;
  readonly id: string;
}

/** The streams of a run: the first `streams` of the written ones. */
export const inPlay = (texture: WaitTexture): ReadonlyArray<string> =>
  WRITTEN.slice(0, texture.streams);

/** The stream a drawn number names among those in play. */
export const streamOf = (texture: WaitTexture, drawn: number): string => {
  const streams = inPlay(texture);

  return Arr.getUnsafe(streams, drawn % streams.length);
};

/** A history: two entries on the waited stream first, so every run waits on a stream that holds some, then the drawn appends. */
export const historyMoves = (texture: WaitTexture): ReadonlyArray<Move> => [
  { stream: WAITED, id: "h-first" },
  { stream: WAITED, id: "h-second" },
  ...texture.history.map((drawn, at) => ({ stream: streamOf(texture, drawn), id: `h${at}` })),
];

/** The heads of the streams a run wrote, and the count of the log: what a law holds each answer to. */
export class Heads {
  private readonly counts = new Map<string, number>();

  private total = 0;

  /** The head of a stream: 0 when nothing was kept on it. */
  of(stream: string): number {
    return this.counts.get(stream) ?? 0;
  }

  /** The count of every entry kept. */
  get log(): number {
    return this.total;
  }

  /** One more entry kept on `stream`. */
  kept(stream: string): void {
    this.counts.set(stream, this.of(stream) + 1);
    this.total += 1;
  }
}

/** Appends moves in order, and answers the heads they left. */
export const playMoves = (
  ledger: Remote,
  moves: ReadonlyArray<Move>,
  leaf: number,
  heads: Heads = new Heads(),
) =>
  Effect.gen(function* () {
    for (const move of moves) {
      yield* put(ledger, move.stream, move.id, entryFor(move.id, leaf));
      heads.kept(move.stream);
    }

    return heads;
  });

/** An append to the waited stream that keeps nothing (d): what it sends, and the answer it must give. */
interface Unkept {
  readonly id: string;
  readonly answer: string;
  readonly send: (ledger: Remote) => Effect.Effect<Entry.Placed, Errors.Refusal | Errors.Failure>;
}

/**
 * The appends of (d) to the waited stream, each past every check before its own: a resend that answers the first `Placed`, an `IdReused`, a
 * `RevisionConflict`, a `BadEntry` for the body and a `TooBig` under the small limit. `said` writes the answers.
 */
export const unkept = (
  head: number,
  leaf: number,
  said: {
    readonly placed: (revision: number, position: number) => string;
    readonly badEntry: (part: Errors.BadEntry["part"]) => string;
    readonly idReused: string;
    readonly tooBig: (bytes: number, limit: number) => string;
    readonly conflict: (expected: number, actual: number) => string;
  },
  bytesOf: (id: string, entry: SentEntry) => number,
): ReadonlyArray<Unkept> => {
  const big = { type: "T", body: "x".repeat(WAIT_LIMIT) };

  return [
    {
      id: "a resend of the first entry",
      answer: said.placed(1, 1),
      send: (ledger) => put(ledger, WAITED, "h-first", entryFor("h-first", leaf)),
    },
    {
      id: "an IdReused",
      answer: said.idReused,
      send: (ledger) => put(ledger, WAITED, "h-first", { type: "T", body: { other: leaf } }),
    },
    {
      id: "a RevisionConflict",
      answer: said.conflict(head + 5, head),
      send: (ledger) =>
        put(ledger, WAITED, "d-conflict", entryFor("d-conflict", leaf), {
          expectedRevision: head + 5,
        }),
    },
    {
      id: "a BadEntry for the body",
      answer: said.badEntry("body"),
      send: (ledger) =>
        appendRaw(ledger, { stream: WAITED, id: "d-body", entry: { type: "T", body: undefined } }),
    },
    {
      id: "a TooBig",
      answer: said.tooBig(bytesOf("d-big", big), WAIT_LIMIT),
      send: (ledger) => put(ledger, WAITED, "d-big", big),
    },
  ];
};
