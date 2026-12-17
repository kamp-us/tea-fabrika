// The list page laws (N4, N5 and S6): a list takes its names from storage one page at a time, and still gives every name of the log as it stood at its first
// page, each once, under one span. `streams` carries N4 and N5 and `spans` carries S6, so every runner of those groups runs them with no change.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Array as Arr, Effect, Option, Stream } from "effect";

import { draw } from "../Draw.test-support.ts";
import { pageSize } from "../internal/pages.ts";
import {
  between,
  failedWith,
  ledgerAttributes,
  send,
  settingsWithLimit,
  watching,
} from "../Ledger.test-support.ts";
import { RemoteLedger } from "../Ledger.ts";
import { listRaw, sorted, startingWith } from "../Streams.test-support.ts";
import {
  type RemoteSubject,
  type SuiteOptions,
  onFreshRemote,
  upTo,
} from "./common.test-support.ts";

// ---- the generators: the plan's classes (n) to (s), one value made for every class in each run

/** The two limits the list page laws run under (s): the default, and a quarter of it, so a page holds 2 names or 8. Both run on workerd too. */
export const NAME_PAGE_LIMITS = [2_000_000, 500_000] as const;

/** The page size under a limit. */
export const namePageOf = (bytes: number): number => pageSize(settingsWithLimit(bytes));

/** What the list page laws draw: where a short count falls, how many pages, and the order the names are written in. */
export const namePageTexture = Arbitrary.all({
  short: between(0, 1_000),
  times: between(2, 3),
  order: Arbitrary.array(between(0, 1_000_000), { minLength: 64, maxLength: 64 }),
});

type NamePageTexture = typeof namePageTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** One stream a law writes: its name, and how many entries it holds. */
interface Named {
  readonly name: string;
  readonly entries: number;
}

/** A whole number from 1 to `p - 1`, from a drawn one: 1 when `p` is 2 or less. */
const belowPage = (drawn: number, p: number): number => 1 + (drawn % Math.max(1, p - 1));

/** (n) How many names a prefix matches, by pages: none, under one page, one page, one page and one, whole pages, whole pages and one. */
const countsOf = (
  texture: NamePageTexture,
  p: number,
): ReadonlyArray<{ readonly id: string; readonly count: number }> => [
  { id: "no name", count: 0 },
  { id: "under one page", count: belowPage(texture.short, p) },
  { id: "one page", count: p },
  { id: "one page and one", count: p + 1 },
  { id: `${texture.times} pages`, count: texture.times * p },
  { id: `${texture.times} pages and one`, count: texture.times * p + 1 },
];

/** The prefix of the `at`-th count class: `pre3/` is the class of one page and one. */
const classPrefix = (at: number): string => `pre${at}/`;

/**
 * (n) and (q) The names of each count class, under its own prefix: the first name of a class holds more entries than a page, so its rows outnumber the
 * page, and every other name holds one.
 */
export const countClassesOf = (
  texture: NamePageTexture,
  p: number,
): ReadonlyArray<{
  readonly id: string;
  readonly prefix: string;
  readonly names: ReadonlyArray<Named>;
}> =>
  countsOf(texture, p).map((each, at) => ({
    id: each.id,
    prefix: classPrefix(at),
    names: Arr.makeBy(each.count, (index) => ({
      name: `${classPrefix(at)}n/${index}`,
      entries: index === 0 ? p + 1 : 1,
    })),
  }));

/**
 * (o) Two names whose order differs by provider: `B` before `a` by code unit and `a` before `B` by `localeCompare`; `z｡x` before `z😀x` by UTF-8 byte and
 * after it by UTF-16 unit. Each pair comes after `offset` filler digits, which sort before it in every order, under its own prefix, one prefix for each offset
 * from 0 to `p - 1`, so in every run the pair falls across a page's end.
 */
const PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["B", "a"],
  ["z｡x", "z😀x"],
];

const orderClassesOf = (
  p: number,
): ReadonlyArray<{ readonly prefix: string; readonly names: ReadonlyArray<Named> }> =>
  PAIRS.flatMap((pair, at) =>
    Arr.makeBy(p, (offset) => {
      const prefix = `ord${at}/${offset}/`;

      return {
        prefix,
        names: [...Arr.makeBy(offset, (index) => `${index}`), ...pair].map((name) => ({
          name: `${prefix}${name}`,
          entries: 1,
        })),
      };
    }),
  );

/**
 * (p) The prefixes past the count and order classes: the empty one, a prefix that is itself a stream's name (`pre3`, beside the class `pre3/`), and that
 * prefix's neighbors in byte order that it does not match: a shorter name, one just under it and one just over it.
 */
const NEIGHBORS: ReadonlyArray<Named> = [
  { name: "pre3", entries: 1 },
  { name: "pre", entries: 1 },
  { name: "prd~", entries: 1 },
  { name: "prf", entries: 1 },
];

const EDGE_PREFIXES: ReadonlyArray<string> = ["", "pre3", "pre", "prd", "prf", "pr"];

/** Every stream N4 writes, and every prefix it lists. */
const listLayoutOf = (
  texture: NamePageTexture,
  p: number,
): { readonly streams: ReadonlyArray<Named>; readonly prefixes: ReadonlyArray<string> } => {
  const counted = countClassesOf(texture, p);
  const ordered = orderClassesOf(p);

  return {
    streams: [
      ...counted.flatMap((each) => each.names),
      ...ordered.flatMap((each) => each.names),
      ...NEIGHBORS,
    ],
    prefixes: [
      ...EDGE_PREFIXES,
      ...counted.map((each) => each.prefix),
      ...ordered.map((each) => each.prefix),
    ],
  };
};

/** Every append of these streams, each stream's entries in revision order, shuffled across streams by the drawn order. */
const appendsOf = (
  texture: NamePageTexture,
  streams: ReadonlyArray<Named>,
): ReadonlyArray<{ readonly stream: string; readonly id: string }> =>
  streams
    .flatMap((each) =>
      upTo(each.entries).map((revision) => ({ stream: each.name, id: `e${revision}` })),
    )
    .map((move, at) => ({ move, key: texture.order[at % texture.order.length] ?? 0, at }))
    .toSorted((left, right) => left.key - right.key || left.at - right.at)
    .map(({ move }) => move);

/** Writes the streams, each one's entries oldest first, in the drawn order across streams. */
export const writeStreams = (
  ledger: RemoteLedger["Service"],
  texture: NamePageTexture,
  streams: ReadonlyArray<Named>,
) =>
  Effect.forEach(
    appendsOf(texture, streams),
    (move) => send(ledger, move.stream, move.id, { type: "T", body: {} }),
    {
      concurrency: 1,
      discard: true,
    },
  );

/** Names given more than once by a list, so a failure prints them. */
const repeated = (names: ReadonlyArray<string>): ReadonlyArray<string> =>
  names.filter((name, at) => names.indexOf(name) !== at);

// ---- N4 and N5, in `streams`

export const listPages = <E>(subject: RemoteSubject<E>, options: SuiteOptions): void => {
  const fresh = onFreshRemote(subject);
  const run = draw(options.runs, options.timeout);

  // Plant: stop after the first page (n, one page and one); end on a page of p (n, whole pages and one); first page as `stream > prefix` (p, `pre3`); SELECT
  // without DISTINCT, deduped in the draft (q); memory's page sorted by `localeCompare` but walked by `>` (o, `B` and `a`); the SQLite page re-sorted with
  // `toSorted()` (o, the UTF-16 pair); the cursor as `>=` in either provider (n).
  it.effect.prop(
    "N4 a list pages through every name: under either page size, a list of any prefix whose names fill any number of pages, whose names sort differently by provider, and whose names hold more entries than a page, gives exactly the names that start with the prefix, each once, compared as sets",
    { texture: namePageTexture },
    ({ texture }) =>
      Effect.forEach(
        NAME_PAGE_LIMITS,
        (bytes) =>
          fresh(
            Effect.gen(function* () {
              const ledger = yield* RemoteLedger;
              const p = namePageOf(bytes);
              const layout = listLayoutOf(texture, p);
              const names = layout.streams.map((each) => each.name);

              yield* writeStreams(ledger, texture, layout.streams);

              for (const prefix of layout.prefixes) {
                const given = yield* listRaw(ledger, prefix);

                expect(
                  repeated(given),
                  `a page of ${p}, prefix ${JSON.stringify(prefix)}: no name twice`,
                ).toEqual([]);
                expect(
                  sorted(given),
                  `a page of ${p}, prefix ${JSON.stringify(prefix)}: every name, once`,
                ).toEqual(startingWith(names, prefix));
              }
            }),
            bytes,
          ),
        { concurrency: 1, discard: true },
      ),
    run,
  );

  // Plant: drop the `position <= ?` bound and memory's first-entry check (the new stream is listed); bound by `position < ?` (the stream on the bound is lost);
  // read `last()` on every page (the new stream is listed). Through a stub the caller may pull ahead, so there the first and last may stay green.
  it.effect.prop(
    "N5 a list gives the log as it stood at its first page: under either page size, a stream made between two pages of a list is not in it, a stream appended to mid-list is given once, the stream whose only entry is the log's last at the first page is given, and a list after gives the new stream",
    { texture: namePageTexture },
    ({ texture }) =>
      Effect.forEach(
        NAME_PAGE_LIMITS,
        (bytes) =>
          fresh(
            Effect.gen(function* () {
              const ledger = yield* RemoteLedger;
              const p = namePageOf(bytes);

              for (const [at, count] of [p + 1, texture.times * p + 1].entries()) {
                const prefix = `new${at}/`;
                const streams = Arr.makeBy(count, (index): Named => ({
                  name: `${prefix}${index}`,
                  entries: 1,
                }));
                const names = streams.map((each) => each.name);
                const late = `${prefix}~~`;

                // The drawn order across every stream but the one named last, which is written last: its only entry is the log's last when the list starts.
                yield* writeStreams(ledger, texture, streams.slice(0, -1));
                yield* send(ledger, Arr.getUnsafe(names, count - 1), "e1", { type: "T", body: {} });

                const given: Array<string> = [];

                // The first page has been taken once its last name is given: then a new stream is made, and a name given and one not yet given grow.
                const landing = Effect.gen(function* () {
                  // A list of more than a page has a name not yet given after its first page.
                  const ahead = Arr.getUnsafe(
                    names.filter((name) => !given.includes(name)),
                    0,
                  );

                  yield* send(ledger, late, "e1", { type: "T", body: {} });
                  yield* send(ledger, Arr.getUnsafe(given, 0), "e2", { type: "T", body: {} });
                  yield* send(ledger, ahead, "e2", { type: "T", body: {} });
                });

                yield* Stream.runDrain(
                  ledger.streams(prefix).pipe(
                    Stream.tap((name) =>
                      Effect.suspend(() => {
                        given.push(name);

                        return given.length === p ? landing : Effect.void;
                      }),
                    ),
                  ),
                );

                expect(repeated(given), `a page of ${p}, ${count} names: no name twice`).toEqual(
                  [],
                );
                expect(
                  sorted(given),
                  `a page of ${p}, ${count} names: the names at the first page, and no new one`,
                ).toEqual(sorted(names));
                expect(
                  sorted(yield* listRaw(ledger, prefix)),
                  `a page of ${p}: a list after gives the new stream`,
                ).toEqual(sorted([...names, late]));
              }
            }),
            bytes,
          ),
        { concurrency: 1, discard: true },
      ),
    run,
  );
};

// ---- S6, in `spans`

/** The attribute a list's span counts its names in. */
const COUNT = "kalfa.ledger.stream_count";

export const listPageSpans = <E>(subject: RemoteSubject<E>, options: SuiteOptions): void => {
  const fresh = onFreshRemote(subject);
  const run = draw(options.runs, options.timeout);

  // Plant: collect every page before giving the first (the stopped list counts every name); give each page its own `Effect.fn("ledger.streams")`; set the
  // count from the last page alone (n); keep today's span that ends before the stream is pulled (the stopped list counts every name).
  it.effect.prop(
    "S6 one span per list, whatever its pages: under either page size, each list ends exactly one span named ledger.streams, not failed; run to its end, its count is the names it gave; stopped after one name, its count is at least 1 and at most one page",
    { texture: namePageTexture },
    ({ texture }) =>
      Effect.forEach(
        NAME_PAGE_LIMITS,
        (bytes) =>
          Effect.gen(function* () {
            const p = namePageOf(bytes);
            const classes = countClassesOf(texture, p);
            const stopped = classes.filter((each) => each.names.length > p);
            const watch = yield* watching;

            const answers = yield* fresh(
              Effect.gen(function* () {
                const ledger = yield* RemoteLedger;

                yield* writeStreams(
                  ledger,
                  texture,
                  classes.flatMap((each) => each.names),
                );

                const whole = yield* Effect.forEach(
                  classes,
                  (each) => listRaw(ledger, each.prefix),
                  {
                    concurrency: 1,
                  },
                );

                const first = yield* Effect.forEach(
                  stopped,
                  (each) => Stream.runCollect(ledger.streams(each.prefix).pipe(Stream.take(1))),
                  { concurrency: 1 },
                );

                return { whole, first };
              }),
              bytes,
            ).pipe(Effect.withTracer(watch.tracer));

            const spans = watch.spans.filter((span) => span.name === "ledger.streams");

            expect(spans.length, `a page of ${p}: one span for each list`).toBe(
              classes.length + stopped.length,
            );

            for (const [at, span] of spans.entries()) {
              expect(span.status._tag, `a page of ${p}, list ${at}: the span ended`).toBe("Ended");
              expect(
                Option.isNone(failedWith(span)),
                `a page of ${p}, list ${at}: the span did not fail`,
              ).toBe(true);
            }

            for (const [at, each] of classes.entries()) {
              expect(answers.whole[at]?.length, `a page of ${p}, ${each.id}: the list`).toBe(
                each.names.length,
              );
              expect(
                ledgerAttributes(Arr.getUnsafe(spans, at))[COUNT],
                `a page of ${p}, ${each.id}: the count is what it gave`,
              ).toBe(each.names.length);
            }

            for (const [at, each] of stopped.entries()) {
              const count = ledgerAttributes(Arr.getUnsafe(spans, classes.length + at))[COUNT];

              expect(
                answers.first[at]?.length,
                `a page of ${p}, ${each.id}: stopped after one name`,
              ).toBe(1);
              expect(
                typeof count === "number" && count >= 1 && count <= p,
                `a page of ${p}, ${each.id}: stopped, its count ${String(count)} is at most one page`,
              ).toBe(true);
            }
          }),
        { concurrency: 1, discard: true },
      ),
    run,
  );
};
