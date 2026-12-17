// The page laws (L1 to L4 and L6): a read takes its stream from storage one page at a time, and still gives the whole stream, once, in order, under one span; a
// step's read answers one page and where the next starts. `suite` carries L1 and L2, `spans` carries L3 and `transactions` carries L4 and L6, so every runner
// of those groups runs them with no change.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Array as Arr, Effect, Option, Result, Stream } from "effect";

import { draw } from "../Draw.test-support.ts";
import type { Entry } from "../Entry.ts";
import { PAGE_MOST, pageSize } from "../internal/pages.ts";
import {
  asId,
  asRevision,
  between,
  failedWith,
  ledgerAttributes,
  send,
  settingsWithLimit,
  take,
  watching,
} from "../Ledger.test-support.ts";
import {
  Ledger,
  type Page,
  RemoteLedger,
  type StepReadOptions,
  type Transaction,
} from "../Ledger.ts";
import { pagesOf, walked } from "../Walk.test-support.ts";
import {
  type RemoteSubject,
  type Subject,
  type SuiteOptions,
  onFresh,
  onFreshRemote,
  revisionList,
  upTo,
} from "./common.test-support.ts";

// ---- the generators: the plan's classes (a) to (d), (f), (g), (l) and (s), one value made for every class in each run

/** The two limits the page laws run under (d): the default, and a quarter of it. Both are at or under the platform's row limit, so they run on workerd too. */
const PAGE_LIMITS = [2_000_000, 500_000] as const;

/** The page size under one of `PAGE_LIMITS`. */
const pageOf = (bytes: number): number => pageSize(settingsWithLimit(bytes));

/** What the page laws draw: where a short length, an `after` inside the first page and a removed row fall, how many pages, and how many entries land between pages. */
export const pageTexture = Arbitrary.all({
  short: between(0, 1_000),
  times: between(2, 3),
  inside: between(0, 1_000),
  landing: between(1, 3),
});

type PageTexture = typeof pageTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** A whole number from 1 to `p - 1`, from a drawn one: 1 when `p` is 2 or less. */
const belowPage = (drawn: number, p: number): number => 1 + (drawn % Math.max(1, p - 1));

/** (a) One stream's length for each class, by pages: none, under one page, one page, one page and one, whole pages, whole pages and one. */
export const lengthsOf = (
  texture: PageTexture,
  p: number,
): ReadonlyArray<{ readonly id: string; readonly length: number }> => [
  { id: "empty", length: 0 },
  { id: "under one page", length: belowPage(texture.short, p) },
  { id: "one page", length: p },
  { id: "one page and one", length: p + 1 },
  { id: `${texture.times} pages`, length: texture.times * p },
  { id: `${texture.times} pages and one`, length: texture.times * p + 1 },
];

/** (b) Where a read of a stream of `length` starts, each class once: 0, inside the first page, a page's end, the head minus 1, the head, past the head. */
const aftersOf = (texture: PageTexture, p: number, length: number): ReadonlyArray<number> =>
  [0, belowPage(texture.inside, p), p, length - 1, length, length + 1].filter(
    (after) => after >= 0,
  );

/** The type most entries have. */
const MOST = "Kept";

/** The type a whole page in the middle has: the entries from `p + 1` to `2p`. */
const MIDDLE = "Middle";

/** The type of the entry at `revision`, under a page size of `p`: the second page is all of `MIDDLE`. */
const typeAt = (revision: number, p: number): string =>
  revision > p && revision <= 2 * p ? MIDDLE : MOST;

/** (c) The types a read asks for, each class once: none, ones every entry has, one a whole middle page lacks, one no entry has. */
const TYPE_CLASSES: ReadonlyArray<{
  readonly id: string;
  readonly types: Arr.NonEmptyReadonlyArray<string> | undefined;
}> = [
  { id: "no types", types: undefined },
  { id: "every entry's types", types: [MOST, MIDDLE] },
  { id: "a type the middle page lacks", types: [MOST] },
  { id: "a type no entry has", types: ["Absent"] },
];

/** The entry at `revision`, as a law sends it and reads it back. */
const entryAt = (revision: number, p: number) => ({
  type: typeAt(revision, p),
  body: { revision },
});

/** One entry as the page laws compare it: what was sent, and where it sits. */
const seen = (entry: Entry) => [entry.revision, entry.id, entry.type, entry.body] as const;

/** What a read of a stream of `length`, laid out by `typeAt`, must give after `after` among `types`, as `seen` writes it. */
const expectedOf = (
  length: number,
  p: number,
  after: number,
  types: ReadonlyArray<string> | undefined,
) =>
  upTo(length)
    .filter(
      (revision) =>
        revision > after && (types === undefined || types.includes(typeAt(revision, p))),
    )
    .map((revision) => [revision, `e${revision}`, typeAt(revision, p), { revision }] as const);

/** The stream of the `at`-th length class. */
const streamOf = (at: number): string => `pages/${at}`;

/** Writes `length` entries to `stream`, from revision `from + 1`, laid out by `typeAt`. */
const write = (
  ledger: RemoteLedger["Service"],
  stream: string,
  from: number,
  length: number,
  p: number,
) =>
  Effect.forEach(
    upTo(length).map((at) => from + at),
    (revision) => send(ledger, stream, `e${revision}`, entryAt(revision, p)),
    { concurrency: 1, discard: true },
  );

// ---- L1 and L2, in `suite`

export const readPages = <E>(subject: RemoteSubject<E>, options: SuiteOptions): void => {
  const fresh = onFreshRemote(subject);
  const run = draw(options.runs, options.timeout);

  // Plant: move the cursor by the last entry given, not the last row taken (c); stop after the first page (a); end on a page shorter than p counted after the
  // type filter (a, c); bind `after + 1` in ENTRIES (b); slice the memory ledger's page from `after + 1` (a, d).
  it.effect.prop(
    "L1 a read pages through the whole stream: under either page size, a read of a stream of any length by pages, from any after, asking for any types, gives exactly the stream's entries after it of those types, oldest first, each once",
    { texture: pageTexture },
    ({ texture }) =>
      Effect.forEach(
        PAGE_LIMITS,
        (bytes) =>
          fresh(
            Effect.gen(function* () {
              const ledger = yield* RemoteLedger;
              const p = pageOf(bytes);
              const lengths = lengthsOf(texture, p);

              yield* Effect.forEach(
                lengths,
                (each, at) => write(ledger, streamOf(at), 0, each.length, p),
                {
                  concurrency: 1,
                  discard: true,
                },
              );

              for (const [at, each] of lengths.entries()) {
                for (const after of aftersOf(texture, p, each.length)) {
                  for (const asked of TYPE_CLASSES) {
                    const given = yield* take(
                      ledger,
                      streamOf(at),
                      asRevision(after),
                      asked.types === undefined ? undefined : { types: asked.types },
                    );

                    expect(
                      given.map(seen),
                      `a page of ${p}, ${each.id} (${each.length}), after ${after}, ${asked.id}`,
                    ).toEqual(expectedOf(each.length, p, after, asked.types));
                  }
                }
              }
            }),
            bytes,
          ),
        { concurrency: 1, discard: true },
      ),
    run,
  );

  // Plant: read the head again on every page; end on a short page with no head bound. Through a stub the caller may pull ahead, so there it may stay green.
  it.effect.prop(
    "L2 a read stops at the head it saw first: under either page size, entries appended to a stream between the first page of a read and the rest are not in that read, and a read after it gives them",
    { texture: pageTexture },
    ({ texture }) =>
      Effect.forEach(
        PAGE_LIMITS,
        (bytes) =>
          fresh(
            Effect.gen(function* () {
              const ledger = yield* RemoteLedger;
              const p = pageOf(bytes);

              for (const [at, length] of [p + 1, texture.times * p + 1].entries()) {
                const stream = streamOf(at);

                yield* write(ledger, stream, 0, length, p);

                // The first page has been taken once its last entry is given: then the new entries land, and the rest is pulled.
                const given = yield* Stream.runCollect(
                  ledger
                    .read(stream, asRevision(0))
                    .pipe(
                      Stream.tap((entry) =>
                        entry.revision === p
                          ? write(ledger, stream, length, texture.landing, p)
                          : Effect.void,
                      ),
                    ),
                );

                expect(
                  revisionList(given),
                  `a page of ${p}, ${length} entries, ${texture.landing} landing`,
                ).toEqual(upTo(length));
                expect(
                  revisionList(yield* take(ledger, stream, asRevision(0))),
                  `a page of ${p}: the entries that landed were kept`,
                ).toEqual(upTo(length + texture.landing));
              }
            }),
            bytes,
          ),
        { concurrency: 1, discard: true },
      ),
    run,
  );
};

// ---- L3, in `spans`

/** The attribute a read's span counts its entries in. */
const COUNT = "messaging.batch.message_count";

export const readPageSpans = <E>(subject: Subject<E>, options: SuiteOptions): void => {
  const fresh = onFresh(subject);
  const run = draw(options.runs, options.timeout);

  // Plant: collect every page before giving the first (the stopped read counts the whole stream); give each page its own `Effect.fn("ledger.read")`; set the count
  // from the last page alone (a); keep today's span that ends before the stream is pulled (the count is 0).
  it.effect.prop(
    "L3 one span per read, whatever its pages: under either page size, each read ends exactly one span named ledger.read, not failed; run to its end, its count is the entries it gave; stopped after one entry, its count is at least 1 and at most one page",
    { texture: pageTexture },
    ({ texture }) =>
      Effect.forEach(
        PAGE_LIMITS,
        (bytes) =>
          Effect.gen(function* () {
            const p = pageOf(bytes);
            const lengths = lengthsOf(texture, p);
            const watch = yield* watching;

            const whole = lengths.flatMap((each, at) =>
              TYPE_CLASSES.map((asked) => ({ at, each, asked })),
            );
            const stopped = lengths.flatMap((each, at) => (each.length > p ? [{ at, each }] : []));

            const answers = yield* fresh(
              Effect.gen(function* () {
                const ledger = yield* Ledger;

                yield* Effect.forEach(
                  lengths,
                  (each, at) => write(ledger, streamOf(at), 0, each.length, p),
                  {
                    concurrency: 1,
                    discard: true,
                  },
                );

                const read = yield* Effect.forEach(
                  whole,
                  ({ at, asked }) =>
                    take(
                      ledger,
                      streamOf(at),
                      0,
                      asked.types === undefined ? undefined : { types: asked.types },
                    ),
                  { concurrency: 1 },
                );

                const first = yield* Effect.forEach(
                  stopped,
                  ({ at }) =>
                    Stream.runCollect(
                      ledger.read(streamOf(at), asRevision(0)).pipe(Stream.take(1)),
                    ),
                  { concurrency: 1 },
                );

                return { read, first };
              }),
              bytes,
            ).pipe(Effect.withTracer(watch.tracer));

            const spans = watch.spans.filter((span) => span.name === "ledger.read");

            expect(spans.length, `a page of ${p}: one span for each read`).toBe(
              whole.length + stopped.length,
            );

            for (const [at, span] of spans.entries()) {
              expect(span.status._tag, `a page of ${p}, read ${at}: the span ended`).toBe("Ended");
              expect(
                Option.isNone(failedWith(span)),
                `a page of ${p}, read ${at}: the span did not fail`,
              ).toBe(true);
            }

            for (const [at, { each, asked }] of whole.entries()) {
              const expected = expectedOf(each.length, p, 0, asked.types).length;

              expect(
                answers.read[at]?.length,
                `a page of ${p}, ${each.id}, ${asked.id}: the read`,
              ).toBe(expected);
              expect(
                ledgerAttributes(Arr.getUnsafe(spans, at))[COUNT],
                `a page of ${p}, ${each.id}, ${asked.id}: the count is what it gave`,
              ).toBe(expected);
            }

            for (const [at, { each }] of stopped.entries()) {
              const count = ledgerAttributes(Arr.getUnsafe(spans, whole.length + at))[COUNT];

              expect(
                answers.first[at]?.length,
                `a page of ${p}, ${each.id}: stopped after one entry`,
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

// ---- L4 and L6, in `transactions`

/** The stream L4 and L6 write past the most entries a page ever holds. */
const LONG = "pages/long";

/** A step's read's options: the types asked for and the limit, each only when given, and none at all when neither is. */
const stepOptions = (
  types: Arr.NonEmptyReadonlyArray<string> | undefined,
  limit?: number,
): StepReadOptions | undefined =>
  types === undefined && limit === undefined
    ? undefined
    : { ...(types === undefined ? {} : { types }), ...(limit === undefined ? {} : { limit }) };

/** (l) The limits a step's read asks for, each class once: none, 1, one drawn from 1 to `p`, `p`, `p + 1`, and 10,000. */
export const limitsOf = (texture: PageTexture, p: number): ReadonlyArray<number | undefined> => [
  undefined,
  1,
  1 + (texture.inside % p),
  p,
  p + 1,
  10_000,
];

/**
 * What one page of a step's read must be, after `after` on a stream whose head is `head`, laid out by `typeAt`: the entries among `types` of the next
 * `min(limit ?? p, p, head - after)` revisions, and the last of those revisions as `next` while it is below the head.
 */
const pageExpected = (
  head: number,
  p: number,
  after: number,
  types: ReadonlyArray<string> | undefined,
  limit: number | undefined,
) => {
  const taken = upTo(Math.max(0, Math.min(limit ?? p, p, head - after))).map((n) => after + n);
  const last = taken.at(-1);

  return {
    entries: expectedOf(head, p, after, types).filter(([revision]) => taken.includes(revision)),
    next: last === undefined || last >= head ? Option.none() : Option.some(last),
  };
};

/** One page as the laws compare it. */
const pageSeen = (page: Page) => ({ entries: page.entries.map(seen), next: page.next });

/** Appends `count` entries to `stream` inside a step, from revision `from + 1`, laid out by `typeAt`. A refused append throws, so the step keeps none. */
const appendIn = (
  tx: Transaction,
  stream: string,
  from: number,
  count: number,
  p: number,
): void => {
  for (const revision of upTo(count).map((n) => from + n)) {
    const placed = tx.append(stream, asId(`e${revision}`), entryAt(revision, p));

    if (Result.isFailure(placed)) {
      throw new Error(`the step's append was refused: ${placed.failure._tag}`);
    }
  }
};

export const stepPages = <E>(subject: Subject<E>, options: SuiteOptions): void => {
  const fresh = onFresh(subject);
  const run = draw(options.runs, options.timeout);

  // Plant: take `next` from the last entry given, not the last row taken (c: a page with no entry asked for ends the walk); answer `next` none when a page
  // holds fewer entries than its limit after the type filter (c); keep the head read before the step's appends for the walk's later pages (s).
  it.effect.prop(
    "L4 a step walks past one page: under either page size, walking a step's read from any after along each page's next until none gives exactly the stream's entries after it, of the types asked for, oldest first, each once, the step's own appends included, whether made before the walk or between its pages; and so does a walk of a stream longer than the most a page holds",
    { texture: pageTexture },
    ({ texture }) =>
      Effect.forEach(
        PAGE_LIMITS,
        (bytes) =>
          fresh(
            Effect.gen(function* () {
              const ledger = yield* Ledger;
              const p = pageOf(bytes);
              const lengths = lengthsOf(texture, p);

              yield* Effect.forEach(
                lengths,
                (each, at) => write(ledger, streamOf(at), 0, each.length, p),
                {
                  concurrency: 1,
                  discard: true,
                },
              );

              for (const [at, each] of lengths.entries()) {
                const stream = streamOf(at);
                const head = each.length + texture.landing;
                const asked = aftersOf(texture, p, head).flatMap((after) =>
                  TYPE_CLASSES.map((types) => ({ after, types })),
                );

                // The step appends first, then walks from every after, asking for every class of types.
                const read = yield* ledger.transaction((tx) => {
                  appendIn(tx, stream, each.length, texture.landing, p);

                  return asked.map(({ after, types }) =>
                    walked(tx, stream, asRevision(after), stepOptions(types.types)).map(seen),
                  );
                });

                for (const [index, { after, types }] of asked.entries()) {
                  expect(
                    read[index],
                    `a page of ${p}, ${each.id} and ${texture.landing} in the step, after ${after}, ${types.id}`,
                  ).toEqual(expectedOf(head, p, after, types.types));
                }

                // (s) The step appends between the first page of its walk and the rest: the walk gives them too.
                if (head > p) {
                  const landed = yield* ledger.transaction((tx) => {
                    let appended = false;

                    return pagesOf(tx, stream, asRevision(0), undefined, () => {
                      if (!appended) {
                        appended = true;
                        appendIn(tx, stream, head, texture.landing, p);
                      }
                    }).flatMap((page) => page.entries.map(seen));
                  });

                  expect(
                    landed,
                    `a page of ${p}, ${each.id}: ${texture.landing} appended between the walk's pages`,
                  ).toEqual(expectedOf(head + texture.landing, p, 0, undefined));
                }
              }

              // (e) A stream longer than the most a page ever holds, under the default limit only: one step writes it, and walks it.
              if (bytes === PAGE_LIMITS[0]) {
                const long = PAGE_MOST + texture.times;
                const asked = [0, belowPage(texture.inside, p), PAGE_MOST - 1, long - 1].flatMap(
                  (after) => TYPE_CLASSES.map((types) => ({ after, types })),
                );

                const read = yield* ledger.transaction((tx) => {
                  appendIn(tx, LONG, 0, long, p);

                  return asked.map(({ after, types }) =>
                    walked(tx, LONG, asRevision(after), stepOptions(types.types)).map(seen),
                  );
                });

                for (const [index, { after, types }] of asked.entries()) {
                  expect(
                    read[index],
                    `a step's walk of ${long} entries, after ${after}, ${types.id}`,
                  ).toEqual(expectedOf(long, p, after, types.types));
                }
              }
            }),
            bytes,
          ),
        { concurrency: 1, discard: true },
      ),
    run,
  );

  // Plant: default the limit to `head - after`, today's whole rest (a: one page and one gives p + 1); honor a limit above a page (l: p + 1 and 10,000);
  // cap a page at PAGE_MOST, not p (e with 10,000); answer `next` some at the head (b: the head minus 1).
  it.effect.prop(
    "L6 a step's read holds one page: under either page size, each step's read takes at most min(limit or p, p) rows: its entries are those of the types asked for among the next min(limit or p, p, head - after) entries after it, in order, and its next is the last of those revisions exactly when it is below the head, else none; and so on a stream longer than the most a page holds",
    { texture: pageTexture },
    ({ texture }) =>
      Effect.forEach(
        PAGE_LIMITS,
        (bytes) =>
          fresh(
            Effect.gen(function* () {
              const ledger = yield* Ledger;
              const p = pageOf(bytes);
              const lengths = lengthsOf(texture, p);
              const limits = limitsOf(texture, p);

              yield* Effect.forEach(
                lengths,
                (each, at) => write(ledger, streamOf(at), 0, each.length, p),
                {
                  concurrency: 1,
                  discard: true,
                },
              );

              for (const [at, each] of lengths.entries()) {
                const asked = aftersOf(texture, p, each.length).flatMap((after) =>
                  limits.flatMap((limit) => TYPE_CLASSES.map((types) => ({ after, limit, types }))),
                );

                const read = yield* ledger.transaction((tx) =>
                  asked.map(({ after, limit, types }) =>
                    pageSeen(
                      tx.read(streamOf(at), asRevision(after), stepOptions(types.types, limit)),
                    ),
                  ),
                );

                for (const [index, { after, limit, types }] of asked.entries()) {
                  expect(
                    read[index],
                    `a page of ${p}, ${each.id} (${each.length}), after ${after}, limit ${String(limit)}, ${types.id}`,
                  ).toEqual(pageExpected(each.length, p, after, types.types, limit));
                }
              }

              // (e) A stream longer than the most a page ever holds: a page is still at most p, whatever the limit.
              if (bytes === PAGE_LIMITS[0]) {
                const long = PAGE_MOST + texture.times;

                yield* write(ledger, LONG, 0, long, p);

                const asked = [0, PAGE_MOST - 1, long - 1].flatMap((after) =>
                  limits.map((limit) => ({ after, limit })),
                );

                const read = yield* ledger.transaction((tx) =>
                  asked.map(({ after, limit }) =>
                    pageSeen(tx.read(LONG, asRevision(after), stepOptions(undefined, limit))),
                  ),
                );

                for (const [index, { after, limit }] of asked.entries()) {
                  expect(
                    read[index],
                    `a step's read of ${long} entries, after ${after}, limit ${String(limit)}`,
                  ).toEqual(pageExpected(long, p, after, undefined, limit));
                }
              }
            }),
            bytes,
          ),
        { concurrency: 1, discard: true },
      ),
    run,
  );
};
