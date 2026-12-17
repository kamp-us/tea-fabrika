// What the listing laws share (N1 to N5, G1, S5 and S6): the stream names a run writes, the prefixes it asks for, the streams whose every append is refused, and a
// list sent to a RemoteLedger past the types. Each law applies, to each value it draws, one value made for every class the plan names, so every class is reached
// in every run.
import { Arbitrary, Array as Arr, Effect, Stream } from "effect";

import type * as Errors from "./Errors.ts";
import { between, NAME_CHARS, textBetween } from "./Ledger.test-support.ts";
import { appendRaw, entryFor, put, type Remote } from "./Wait.test-support.ts";

/** What an arbitrary draws. */
type Drawn<A> = A extends Arbitrary.Arbitrary<infer B> ? B : never;

/** A list run to its end, sent as written past the types: the names it gave, in the order it gave them. */
export const listRaw = (
  ledger: Remote,
  prefix: unknown,
): Effect.Effect<ReadonlyArray<string>, Errors.Failure> =>
  Stream.runCollect(
    Stream.unwrap(
      Effect.sync((): Stream.Stream<string, Errors.Failure> =>
        Reflect.apply(ledger.streams, ledger, [prefix]),
      ),
    ),
  );

/** Names sorted, so two lists that promise no order compare as sets; a name given twice stays twice. */
export const sorted = (names: ReadonlyArray<string>): ReadonlyArray<string> => names.toSorted();

/**
 * The names of (i): names that share prefixes, differ only in letter case, hold a character that is a wildcard in SQL `LIKE` or `GLOB` or a regular
 * expression, and hold 2-, 3- and 4-byte characters. `a_b` and `axb` tell `_` as any one character from a plain one, `a%b` and `ab` tell `%` as any run.
 */
export const NAME_POOL: ReadonlyArray<string> = [
  "ci",
  "ci/",
  "ci/requests",
  "ci/requests/7",
  "cj",
  "CI/x",
  "a%b",
  "a_b",
  "axb",
  "ab",
  "a*c",
  "a?c",
  "a[1]",
  "a.b",
  "a\\b",
  "é/x",
  "设x",
  "😀x",
];

/** The characters a drawn name holds: a name's, the wildcards, a slash and characters of 2 and 4 bytes. */
const DRAWN_CHARS: ReadonlyArray<string> = [
  ...NAME_CHARS,
  "%",
  "_",
  "*",
  "?",
  "[",
  ".",
  "\\",
  "/",
  "é",
  "😀",
];

/** What the listing laws draw once: names past the pool, how many entries each name holds, the order they are written in, and how often a refused stream is tried. */
export const namesTexture = Arbitrary.all({
  extra: Arbitrary.array(textBetween(DRAWN_CHARS, 1, 8), { minLength: 0, maxLength: 4 }),
  counts: Arbitrary.array(between(1, 6), { minLength: 22, maxLength: 22 }),
  order: Arbitrary.array(between(0, 1_000_000), { minLength: 140, maxLength: 140 }),
  tries: between(1, 3),
  leaf: between(0, 1_000_000),
});

type NamesTexture = Drawn<typeof namesTexture>;

/** The names a run writes: the pool and the drawn names, each once. */
export const namesOf = (texture: NamesTexture): ReadonlyArray<string> => [
  ...new Set([...NAME_POOL, ...texture.extra]),
];

/** The appends of a run: each name as often as its drawn count (the first at least twice, so a list that gives a name per entry is seen), in a drawn order. */
const namedMoves = (
  texture: NamesTexture,
): ReadonlyArray<{ readonly stream: string; readonly id: string }> => {
  const moves = namesOf(texture).flatMap((name, at) =>
    Arr.range(1, (texture.counts[at] ?? 1) + (at === 0 ? 1 : 0)).map((count) => ({
      stream: name,
      id: `n${at}-${count}`,
    })),
  );

  return moves
    .map((move, at) => ({ move, key: texture.order[at % texture.order.length] ?? 0, at }))
    .toSorted((left, right) => left.key - right.key || left.at - right.at)
    .map(({ move }) => move);
};

/** Writes the run's names, and answers them. */
export const writeNames = (ledger: Remote, texture: NamesTexture) =>
  Effect.gen(function* () {
    for (const move of namedMoves(texture)) {
      yield* put(ledger, move.stream, move.id, entryFor(move.id, texture.leaf));
    }

    return namesOf(texture);
  });

/** The characters that are wildcards somewhere, put in place of a plain character. */
const WILDCARDS: ReadonlyArray<string> = ["_", "%", "*", "?", ".", "["];

/**
 * The prefixes of (i): the empty one, each whole name, each proper prefix by character, each whole name plus one character, each name less its first
 * character (an inner piece, which only a match anywhere finds), the letter case turned, and a wildcard in place of a plain character.
 */
export const prefixesOf = (names: ReadonlyArray<string>): ReadonlyArray<string> => {
  const each = names.flatMap((name) => {
    const chars = Array.from(name);

    return [
      name,
      ...chars.map((_, at) => chars.slice(0, at).join("")),
      `${name}x`,
      chars.slice(1).join(""),
      name.toUpperCase(),
      name.toLowerCase(),
      ...WILDCARDS.flatMap((wildcard) =>
        chars.length < 2
          ? []
          : [`${chars.slice(0, -1).join("")}${wildcard}`, `${Arr.getUnsafe(chars, 0)}${wildcard}`],
      ),
    ];
  });

  return [...new Set(["", ...each])];
};

/** The names a list of `prefix` must give from `names`: those that start with it, compared by text, each once. */
export const startingWith = (names: ReadonlyArray<string>, prefix: string): ReadonlyArray<string> =>
  sorted(names.filter((name) => name.slice(0, prefix.length) === prefix));

/** A stream whose every append is refused (j): its name, the refused append, the refusal, and the kept append that makes it exist after. */
interface RefusedOnly {
  readonly stream: string;
  readonly answer: string;
  readonly refused: (ledger: Remote, at: number) => ReturnType<typeof put>;
  readonly kept: (ledger: Remote) => ReturnType<typeof put>;
}

/** The limit the listing laws run under: small, so an entry past it is short to write. */
export const NAMES_LIMIT = 400;

/** The streams of (j): one refused for its body, one past the limit, and one that conflicts on an empty stream with an expected revision of 1. */
export const refusedOnly = (
  said: {
    readonly badEntry: (part: Errors.BadEntry["part"]) => string;
    readonly tooBig: (bytes: number, limit: number) => string;
    readonly conflict: (expected: number, actual: number) => string;
  },
  bytesOf: (stream: string, id: string, body: string) => number,
): ReadonlyArray<RefusedOnly> => {
  const big = "x".repeat(NAMES_LIMIT);

  return [
    {
      stream: "ci/refused/body",
      answer: said.badEntry("body"),
      refused: (ledger, at) =>
        appendRaw(ledger, {
          stream: "ci/refused/body",
          id: `r${at}`,
          entry: { type: "T", body: undefined },
        }),
      kept: (ledger) => put(ledger, "ci/refused/body", "k", entryFor("k", 0)),
    },
    {
      stream: "ci/refused/big",
      answer: said.tooBig(bytesOf("ci/refused/big", "r0", big), NAMES_LIMIT),
      refused: (ledger) => put(ledger, "ci/refused/big", "r0", { type: "T", body: big }),
      kept: (ledger) => put(ledger, "ci/refused/big", "k", entryFor("k", 0)),
    },
    {
      stream: "ci/refused/conflict",
      answer: said.conflict(1, 0),
      refused: (ledger, at) =>
        put(ledger, "ci/refused/conflict", `r${at}`, entryFor(`r${at}`, 0), {
          expectedRevision: 1,
        }),
      kept: (ledger) =>
        put(ledger, "ci/refused/conflict", "k", entryFor("k", 0), { expectedRevision: 0 }),
    },
  ];
};

/** The prefixes a refused stream would be listed under: every proper prefix and the whole name. */
export const prefixesOfOne = (name: string): ReadonlyArray<string> => {
  const chars = Array.from(name);

  return chars.map((_, at) => chars.slice(0, at + 1).join("")).concat([""]);
};

/**
 * The string prefixes of (k) that are not well-formed: the lone high surrogate that starts the first 4-byte character of `😀x`, a lone low surrogate, and a name
 * with a lone surrogate inside.
 */
export const LONE_PREFIXES: ReadonlyArray<string> = ["\uD83D", "\uDE00", "ci\uD800", "\uDE00x"];

/** The prefixes of (l) through a cast that are no text: none, a number, null, a record with no prototype and a symbol. */
export const BAD_PREFIXES: ReadonlyArray<unknown> = [
  undefined,
  7,
  null,
  Object.create(null),
  Symbol("prefix"),
];

/** What the handle law draws once: a run of appends over several streams, and the handle each call goes through (m). */
export const handlesTexture = Arbitrary.all({
  streams: between(2, 5),
  moves: Arbitrary.array(
    Arbitrary.all({ stream: between(0, 4), via: between(0, 1), back: between(0, 1) }),
    {
      minLength: 2,
      maxLength: 40,
    },
  ),
  leaf: between(0, 1_000_000),
});
