// What the follow laws share (U1 to U6, and the class's S16 to S21): the streams they follow, the histories they draw, a follow sent past the types, and
// how a law gathers what a follow gave. Each law applies, to each value it draws, one value made for every class the plan names, so every class is reached
// in every run: four followed streams hold the four history classes of (a), and every follow starts from each start of (b) its stream allows. No law here
// waits on real time: a follow that must give entries is joined once it gave them all, and one that must give nothing is looked at after the other fibers
// had their turn.
import { Arbitrary, Array as Arr, Deferred, Effect, Fiber, Stream } from "effect";

import type * as Entry from "./Entry.ts";
import type * as Errors from "./Errors.ts";
import {
  between,
  bodies,
  bodyTexture,
  type Json,
  type Sample,
  shapeTexture,
} from "./Ledger.test-support.ts";
import type * as Ledger from "./Ledger.ts";
import { letOthersRun, NEAR, put } from "./Wait.test-support.ts";

/** The calls a client reaches over a connection: what every law of this file runs on. */
export type Remote = Ledger.RemoteLedger["Service"];

/** What an arbitrary draws. */
type Drawn<A> = A extends Arbitrary.Arbitrary<infer B> ? B : never;

// ---- the call, sent past the types

/** A follow sent as written, past the types: any stream and any `after`. A throw before the stream exists is a defect of the stream. */
export const followRaw = (
  ledger: Remote,
  stream: unknown,
  after: unknown,
): Stream.Stream<Entry.Entry, Errors.Failure> =>
  Stream.unwrap(
    Effect.sync((): Stream.Stream<Entry.Entry, Errors.Failure> =>
      Reflect.apply(ledger.follow, ledger, [stream, after]),
    ),
  );

// ---- the streams and the histories of (a)

/**
 * The streams a law follows, each holding one history class of (a) before its follows start: none, one entry, exactly one page (2 entries at the default
 * limit), and one to three pages past it (3 to 8). Among them are names a path or a script would split or break.
 */
export const FOLLOWED: ReadonlyArray<string> = ["ci/results", "a", "log/é设😀", "z with space"];

/** The streams a law appends to and never follows: names near the first followed one, which a follow that matches names loosely would take. */
export const BESIDE: ReadonlyArray<string> = NEAR;

/** What the follow laws draw once. */
export const followTexture = Arbitrary.all({
  /** How far past one page the fourth stream's history goes: 3 to 8 entries in all. */
  past: between(1, 6),
  /** Where inside a history a start falls. */
  inside: between(0, 1_000),
  /** How far past the head a start goes (b). */
  beyond: between(1, 3),
  /** For each body class of (h), the followed stream it is appended to while the follows run, and its place among the other moves. */
  moves: Arbitrary.array(Arbitrary.all({ stream: between(0, 3), key: between(0, 1_000) }), {
    minLength: 17,
    maxLength: 17,
  }),
  /** The appends to streams no follow reads (d), each with its place among the other moves. */
  noise: Arbitrary.array(Arbitrary.all({ stream: between(0, 4), key: between(0, 1_000) }), {
    minLength: 0,
    maxLength: 12,
  }),
  /** The afters of the follows of (e), each a place in the history. */
  afters: Arbitrary.array(between(0, 1_000), { minLength: 5, maxLength: 5 }),
  /** How many follows of one stream run at once (e). */
  followers: between(1, 5),
  /** Where a stopped follow stops, as a place in what it got (U5). */
  stop: between(0, 1_000),
  /** How many entries come while a stopped follow is gone (U5). */
  missed: between(0, 5),
  body: bodyTexture,
  /** The stream names no append would take (c), drawn as the shape laws draw them. */
  shape: shapeTexture,
});

type FollowTexture = Drawn<typeof followTexture>;

/** The history size of each followed stream, by its place in `FOLLOWED`. */
export const historyOf = (texture: FollowTexture): ReadonlyArray<number> => [
  0,
  1,
  2,
  2 + texture.past,
];

/** The bodies of (h): one of each class. */
const bodiesOf = (texture: FollowTexture): ReadonlyArray<Sample<Json>> => bodies(texture.body);

/** The entry a law sends under an id with a body of (h). */
const entryWith = (id: string, body: Json) => ({
  type: id.startsWith("h") ? "Held" : "Moved",
  body,
});

/** One append a law makes. */
export interface Move {
  readonly stream: string;
  readonly id: string;
  readonly body: Json;
}

/** The histories of (a): each followed stream's entries, one body class after another, in a drawn order across the streams. */
export const historyMoves = (texture: FollowTexture): ReadonlyArray<Move> => {
  const classes = bodiesOf(texture);
  const sizes = historyOf(texture);

  return FOLLOWED.flatMap((stream, at) =>
    Array.from({ length: sizes[at] ?? 0 }, (_, n) => ({
      stream,
      id: `h${at}-${n}`,
      body: Arr.getUnsafe(classes, (at * 5 + n) % classes.length).value,
    })),
  );
};

/** The moves while the follows run (d): every body class of (h) to a followed stream, and the drawn appends to streams beside them, in a drawn order. */
export const laterMoves = (texture: FollowTexture): ReadonlyArray<Move> => {
  const classes = bodiesOf(texture);
  const followed = texture.moves.map((move, at) => ({
    key: move.key,
    move: {
      stream: Arr.getUnsafe(FOLLOWED, move.stream),
      id: `m${at}`,
      body: Arr.getUnsafe(classes, at % classes.length).value,
    },
  }));
  const beside = texture.noise.map((move, at) => ({
    key: move.key,
    move: {
      stream: Arr.getUnsafe(BESIDE, move.stream % BESIDE.length),
      id: `n${at}`,
      body: { at },
    },
  }));

  return [...followed, ...beside].toSorted((a, b) => a.key - b.key).map((each) => each.move);
};

/** The last append to each followed stream: once a follow gave it, nothing it gave before can still come. */
export const sentinels = (): ReadonlyArray<Move> =>
  FOLLOWED.map((stream, at) => ({ stream, id: `last-${at}`, body: { last: at } }));

/** Appends moves in order. */
export const playAll = (ledger: Remote, moves: ReadonlyArray<Move>) =>
  Effect.forEach(
    moves,
    (move) => put(ledger, move.stream, move.id, entryWith(move.id, move.body)),
    { discard: true },
  );

/** Appends moves in order, letting every other fiber run before the first and after each, so a follow open beside them hears each one as it is kept. */
export const playWhileFollowing = (ledger: Remote, moves: ReadonlyArray<Move>) =>
  Effect.andThen(
    letOthersRun,
    Effect.forEach(moves, (move) => Effect.andThen(playAll(ledger, [move]), letOthersRun), {
      discard: true,
    }),
  );

/** The head each stream has once these moves are kept. */
export const headsAfter = (moves: ReadonlyArray<Move>): ReadonlyMap<string, number> => {
  const heads = new Map<string, number>();

  for (const move of moves) {
    heads.set(move.stream, (heads.get(move.stream) ?? 0) + 1);
  }

  return heads;
};

/** The starts of (b) a stream of head `head` allows inside its history: 0, a place inside, and the head itself, each once. */
export const startsWithin = (head: number, inside: number): ReadonlyArray<number> => [
  ...new Set([0, head < 2 ? 0 : 1 + (inside % (head - 1)), head]),
];

// ---- gathering what a follow gives

/** A follow run in its own fiber: what it gave so far, and its fiber. */
export interface Following {
  readonly id: string;
  readonly stream: string;
  readonly after: number;
  readonly got: Array<Entry.Entry>;
  readonly fiber: Fiber.Fiber<void, unknown>;
}

/** Runs `follow` in its own fiber, keeping each entry it gives, until it gave `count` (forever when left out). */
export const gather = (
  id: string,
  stream: string,
  after: number,
  follow: Stream.Stream<Entry.Entry, unknown>,
  count?: number,
): Effect.Effect<Following> =>
  Effect.gen(function* () {
    const got: Array<Entry.Entry> = [];
    const kept = follow.pipe(Stream.tap((entry) => Effect.sync(() => got.push(entry))));
    const fiber = yield* Effect.forkChild(
      Stream.runDrain(count === undefined ? kept : Stream.take(kept, count)),
    );

    return { id, stream, after, got, fiber };
  });

/** Runs `follow` in its own fiber, keeping each entry it gives, and answers once it gave `count`: what it gave, and its fiber, still running. */
export const gatherUntil = (follow: Stream.Stream<Entry.Entry, unknown>, count: number) =>
  Effect.gen(function* () {
    const got: Array<Entry.Entry> = [];
    const reached = yield* Deferred.make<void>();
    const fiber = yield* Effect.forkChild(
      Stream.runForEach(follow, (entry) =>
        Effect.suspend(() => {
          got.push(entry);

          return got.length >= count ? Deferred.succeed(reached, undefined) : Effect.void;
        }),
      ),
    );

    // A follow that ends before it gave `count` ends this too, with what it ended with: it never hangs on a count it cannot reach.
    yield* Effect.raceFirst(
      Deferred.await(reached),
      Fiber.join(fiber).pipe(
        Effect.andThen(Effect.die(new Error(`the follow ended after ${got.length} of ${count}`))),
      ),
    );

    return { got, fiber };
  });

/** An entry as JSON text, every field: how a law holds a follow's entry to the one a read gave, with no printer for a body 2,000 levels deep. */
const textOf = (entry: Entry.Entry): string => JSON.stringify(entry);

/** The places where `got` differs from `read`, field by field, as a failure prints them: the revisions, and which entry's text differs. */
export const differences = (
  got: ReadonlyArray<Entry.Entry>,
  read: ReadonlyArray<Entry.Entry>,
): { readonly revisions: ReadonlyArray<number>; readonly differing: ReadonlyArray<number> } => ({
  revisions: got.map((entry) => entry.revision),
  differing: read.flatMap((entry, at) => {
    const given = got[at];

    return given !== undefined && textOf(given) === textOf(entry) ? [] : [entry.revision];
  }),
});
