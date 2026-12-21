// G1 to G13: `GitHub.pages`, a long list read as pages (ticket 1946). Everything runs in memory over the recording stand-in for
// `send` or over the fake `GitHubTest.pages`, as the laws of `call` do. The fake's own law is in TestGitHub.test.ts, the live Layer's
// in GitHubLive.test.ts, and the types in GitHub.types.test.ts. The generators and the headers each law reads are in
// Pages.test-support.ts.
import { assert, describe, expect, it } from "@effect/vitest";
import type { Tracer } from "effect";
import { Cause, Deferred, Effect, Exit, Fiber, Option, Predicate, Stream } from "effect";

import {
  answerBody,
  between,
  failure,
  json,
  ListCheckRuns,
  observed,
  observedWith,
  reasonHeld,
  refusedInput,
  SEED,
  spanText,
  endsInterrupted,
  interruptions,
  untyped,
} from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import type { Runs } from "./Pages.test-support.ts";
import {
  badHeaders,
  drained,
  emptyCases,
  failings,
  cutAt,
  cutDraws,
  failsAt,
  failureDraws,
  fakeList,
  FIRST,
  linkCases,
  linkDraws,
  listKeyCases,
  ListBranchesUnsized,
  LoosePaged,
  markerText,
  nextHeader,
  oddDraws,
  pageLists,
  pagePairs,
  pageReply,
  placesMoved,
  plain,
  queriesMoved,
  queryRead,
  queryText,
  runsInput,
  scripted,
  failureShape,
  SIZE,
  takeDraws,
  ticking,
  viaFake,
  writes,
} from "./Pages.test-support.ts";
import * as GitHubTest from "./TestGitHub.ts";

/** What a caller's Schema reads of the answer, decoded by `call` over a reply: the value each page of `pages` must equal. */
const decodedBy = (list: Runs) =>
  observed(GitHub.call(ListCheckRuns, plainInput()), () => json(answerBody(list))).pipe(
    Effect.map(({ exit }) => (Exit.isSuccess(exit) ? exit.value : undefined)),
  );

const plainInput = () => ({
  params: { owner: "o", repo: "r", ref: "main" },
  query: { per_page: 1 },
});

/** The check runs of `pages`, over the route and the input the laws that script every reply use. */
const scriptedPages = () => GitHub.pages(ListCheckRuns, scripted);

/** The pages a failing stream gave, how it ended, and what the stand-in saw: the stand-in answers request `index` with `answer`. */
const runPages = (
  answer: (index: number) => GitHub.Reply,
  options?: { readonly take?: number },
) => {
  const stream = drained(
    options?.take === undefined ? scriptedPages() : Stream.take(scriptedPages(), options.take),
  );

  return observedWith(stream.run, (_request, index) => Effect.sync(() => answer(index))).pipe(
    Effect.map((seen) => ({ ...seen, elements: stream.elements })),
  );
};

/** The Undecodable answer a stream failed with, or `undefined` for any other end. */
const undecodedAnswer = (exit: Exit.Exit<unknown, GitHub.GitHubError | GitHub.RateLimited>) => {
  const found = reasonHeld(exit);

  return found !== undefined &&
    Predicate.isTagged(found.reason, "Undecodable") &&
    found.reason.side === "answer"
    ? found.reason
    : undefined;
};

/**
 * What a refusal that nothing failed to decode holds: a message that says why (not an empty one), and no `cause`, not even an
 * empty one, since a cause is where a part of the header or of a query could be carried. The refusals of a `link` header, and of a
 * loop, are these.
 */
const refusalSaysWhy = (label: string, found: GitHub.Undecodable | undefined) => {
  expect(found, `${label}: fails with Undecodable on the answer side`).toBeDefined();
  expect(found?.message.trim(), `${label}: the message says why`).not.toBe("");
  expect(Object.hasOwn(found ?? {}, "cause"), `${label}: no cause`).toBe(false);
};

/** The text a failure renders to: its name, its message and its stack, causes included. */
const rendered = (exit: Exit.Exit<unknown, unknown>): string =>
  Exit.isFailure(exit)
    ? Cause.prettyErrors(exit.cause, { includeCauseInStack: true })
        .flatMap((error) => [error.name, error.message, error.stack ?? ""])
        .join("\n")
    : "";

// G1. Plant: stop after the first page ((a) gives one element); flatten the pages into items ((a)'s element count is the item
// count); fail when no `link` header came ((b) fails).
describe("G1, every page, in order, then the end", () => {
  it.effect.prop(
    "over the fake, the stream gives each page's decoded answer in the list's order, equal to call's decoding of the same bodies, one request per page, and ends with success; a reply with no link header is one page",
    { drawn: pageLists },
    ({ drawn }) =>
      Effect.gen(function* () {
        const input = runsInput(drawn);

        // (a) A list of pages the fake links.
        const listed = yield* observedWith(
          Stream.runCollect(GitHub.pages(ListCheckRuns, input)),
          viaFake(fakeList(drawn.list)),
        );

        const wanted = yield* Effect.forEach(drawn.list, decodedBy, { concurrency: 1 });

        expect(Exit.isSuccess(listed.exit), "a: the stream ends with success").toBe(true);
        expect(listed.requests, "a: one request per page").toHaveLength(drawn.list.length);

        if (Exit.isSuccess(listed.exit)) {
          assert.deepStrictEqual([...listed.exit.value], wanted);
        }

        // (b) One page, and GitHub's `link` header left out because everything fit.
        const single = GitHubTest.answer(ListCheckRuns, () => ({
          check_runs: drawn.single.map(({ id, name, status, conclusion }) => ({
            id,
            name,
            status,
            conclusion,
          })),
        }));

        const alone = yield* observedWith(
          Stream.runCollect(GitHub.pages(ListCheckRuns, input)),
          (request) => Effect.sync(() => single.reply(request)),
        );

        expect(Exit.isSuccess(alone.exit), "b: the stream ends with success").toBe(true);
        expect(alone.requests, "b: one request").toHaveLength(1);

        if (Exit.isSuccess(alone.exit)) {
          assert.deepStrictEqual([...alone.exit.value], [yield* decodedBy(drawn.single)]);
        }
      }),
    { arbitrary: { seed: SEED, runs: 200 } },
  );
});

// G2. Plant: read the first link as the next one ((c)'s prev-first order); compare `rel` with its case ((c)'s `rel="Next"`); match
// `rel` as the whole text only ((c)'s `rel="next last"`); split the header on every comma ((d)'s comma query, (c)'s `title="a, b"`);
// treat any link as next ((e) asks for another page).
describe("G2, reading the link header", () => {
  it.effect.prop(
    "the request after a page with a next link carries exactly that link's query as URL.searchParams reads it, and a header with no next link ends the stream after its page",
    { drawn: linkDraws },
    ({ drawn }) =>
      Effect.gen(function* () {
        for (const each of linkCases(drawn.base, drawn.page, drawn.at)) {
          const { exit, requests, elements } = yield* runPages((index) =>
            index === 0 ? pageReply([], each.header) : pageReply([]),
          );

          expect(Exit.isSuccess(exit), `${each.name}: the stream ends with success`).toBe(true);

          if (each.next === undefined) {
            expect(requests, `${each.name}: no next link, so one request`).toHaveLength(1);
            expect(elements, `${each.name}: one page`).toHaveLength(1);
          } else {
            expect(requests, `${each.name}: a next link, so a second request`).toHaveLength(2);
            expect(elements, `${each.name}: two pages`).toHaveLength(2);
            assert.deepStrictEqual(requests[1]?.query, queryRead(each.next), each.name);
          }

          assert.deepStrictEqual(
            requests[0]?.query,
            { per_page: SIZE },
            `${each.name}: the first request is the caller's`,
          );
        }
      }),
    { arbitrary: { seed: SEED, runs: 60 } },
  );
});

// G3. Plant: treat an unreadable header as no next link; take the first of two next links; write the header into the message;
// read a header with no link at all as zero links ((q)'s `,` ends the stream with success); drop the check for a comma after a link
// ((f)'s two links with no comma between read as a next link).
describe("G3, a header that cannot be read fails the stream", () => {
  it.effect.prop(
    "every page before the bad header's own page is given, that page too, then the stream fails with Undecodable on the answer side holding no part of the header, and nothing more is sent",
    { drawn: oddDraws },
    ({ drawn }) =>
      Effect.gen(function* () {
        const tag = markerText(drawn.which, drawn.base);

        for (const bad of badHeaders(tag, drawn.size + 1)) {
          // The bad header is on page `drawn.size`: the pages before it have good next links.
          const { exit, requests, elements } = yield* runPages((index) =>
            index < drawn.size - 1
              ? pageReply([], nextHeader(pagePairs(index + 2)))
              : index === drawn.size - 1
                ? pageReply([], bad.header)
                : pageReply([]),
          );

          const found = undecodedAnswer(exit);

          refusalSaysWhy(bad.name, found);
          expect(
            found?.message,
            `${bad.name}: the message holds no part of the header`,
          ).not.toContain(tag);
          expect(
            rendered(exit),
            `${bad.name}: the failure renders no part of the header`,
          ).not.toContain(tag);
          expect(elements, `${bad.name}: every page up to and with the bad one`).toHaveLength(
            drawn.size,
          );
          expect(requests, `${bad.name}: nothing more is sent`).toHaveLength(drawn.size);
        }
      }),
    { arbitrary: { seed: SEED, runs: 100 } },
  );
});

// G4. Plant: send the link's path ((g)'s `/repositories/<id>` reaches `Request.path`); lay the link's query over the request's
// instead of replacing it ((h)'s dropped keys are still sent).
describe("G4, the path stays the route's", () => {
  it.effect.prop(
    "every request has the first request's route, method, path, params and auth, and its query is the link's query and nothing else",
    { drawn: oddDraws },
    ({ drawn }) =>
      Effect.gen(function* () {
        const places = placesMoved(drawn.base);
        const queries = queriesMoved(markerText(drawn.which, drawn.base));

        for (const [at, place] of places.entries()) {
          for (const [kind, query] of queries.entries()) {
            // Two hops, each of another place and another query.
            const hops = [
              { place, query },
              {
                place: places[(at + 1) % places.length] ?? place,
                query: queries[(kind + 1) % queries.length] ?? query,
              },
            ];

            const label = `${place.name}, ${query.name}`;

            const replies = hops.map((hop) =>
              pageReply([], `<${hop.place.url}?${queryText(hop.query.pairs)}>; rel="next"`),
            );

            const stream = drained(
              GitHub.pages(ListCheckRuns, { params: scripted.params, query: FIRST }),
            );

            const { exit, requests } = yield* observedWith(stream.run, (_request, index) =>
              Effect.succeed(replies[index] ?? pageReply([])),
            );

            expect(Exit.isSuccess(exit), label).toBe(true);
            expect(requests, label).toHaveLength(3);

            const [first] = requests;

            for (const request of requests) {
              const { query: _, ...rest } = request;
              const { query: __, ...wanted } = first ?? request;

              assert.deepStrictEqual(rest, wanted, `${label}: nothing but the query changes`);
            }

            for (const [index, hop] of hops.entries()) {
              assert.deepStrictEqual(
                requests[index + 1]?.query,
                queryRead(hop.query.pairs),
                `${label}: hop ${index + 1}'s query`,
              );
            }
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 100 } },
  );
});

// G5. Plant: delete the repeat check ((i) sends the same query again, and the law stops the stream at 20 requests); compare the
// query text as written, not by `queryKey` ((i)'s reordered keys loop).
describe("G5, a loop fails, never spins", () => {
  it.effect.prop(
    "a next link whose query, keys in any order, is one this stream already sent fails the stream with Undecodable on the answer side holding no value, after exactly as many requests as distinct queries",
    { drawn: oddDraws },
    ({ drawn }) =>
      Effect.gen(function* () {
        const tag = markerText(drawn.which, drawn.base);

        // The caller's own query, and the queries the stream sends after it: all of them carry the marker.
        const named = plain("check_name", tag);

        const sentQuery = (page: number) =>
          page === 1 ? [plain("per_page", String(SIZE)), named] : pagePairs(page, named);

        for (const length of [0, 1, 2, 3]) {
          for (const back of Array.from({ length: length + 1 }, (_, each) => each)) {
            // Query `back` of the queries sent, its keys written in the order sent, in the reverse order, and turned by each place.
            const sent = sentQuery(back + 1);

            const orders = [
              { name: "as sent", pairs: sent },
              { name: "reversed", pairs: [...sent].reverse() },
              ...sent.slice(1).map((_, turn) => ({
                name: `turned by ${turn + 1}`,
                pairs: [...sent.slice(turn + 1), ...sent.slice(0, turn + 1)],
              })),
            ];

            for (const order of orders) {
              const stream = drained(
                Stream.take(
                  GitHub.pages(ListCheckRuns, {
                    ...scripted,
                    query: { per_page: SIZE, check_name: tag },
                  }),
                  20,
                ),
              );

              const { exit, requests } = yield* observedWith(stream.run, (_request, index) =>
                Effect.succeed(
                  pageReply([], nextHeader(index < length ? sentQuery(index + 2) : order.pairs)),
                ),
              );

              const label = `${length} pages then a link back to query ${back}, ${order.name}`;
              const found = undecodedAnswer(exit);

              refusalSaysWhy(label, found);
              expect(found?.message, `${label}: the message holds no value`).not.toContain(tag);
              expect(requests, `${label}: one request for each distinct query`).toHaveLength(
                length + 1,
              );

              const texts = requests.map((request) =>
                JSON.stringify(
                  Object.entries(request.query)
                    .map(([key, value]) => [key, String(value)])
                    .sort(),
                ),
              );

              expect(new Set(texts).size, `${label}: no query is sent twice`).toBe(texts.length);
            }
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 100 } },
  );
});

// G6. Plant: catch a page's failure and end the stream; map every failure to Undecodable; read the `link` header before the status.
describe("G6, a page that fails fails the stream", () => {
  it.effect.prop(
    "pages 1 to k - 1 are given, then the stream fails with exactly the error call gives for that reply (RateLimited as the service gave it), never a defect and never with success",
    { drawn: failureDraws },
    ({ drawn }) =>
      Effect.gen(function* () {
        for (const each of failings(drawn)) {
          const answer = failsAt(drawn.k, each);

          const stream = drained(scriptedPages());
          const { exit, requests } = yield* observedWith(stream.run, answer);

          // What `call` gives for the same reply.
          const called = yield* observedWith(GitHub.call(ListCheckRuns, plainInput()), (request) =>
            answer(request, drawn.k - 1),
          );

          expect(Exit.isFailure(exit), `${each.name}: the stream does not end with success`).toBe(
            true,
          );
          expect(failure(exit), `${each.name}: a typed failure, never a defect`).toBeDefined();
          expect(stream.elements, `${each.name}: the pages before it`).toHaveLength(drawn.k - 1);
          expect(requests, `${each.name}: nothing is sent after it`).toHaveLength(drawn.k);
          assert.deepStrictEqual(
            failureShape(failure(exit)),
            failureShape(failure(called.exit)),
            each.name,
          );

          if (each.limited !== undefined) {
            expect(failure(exit), `${each.name}: as the service gave it`).toBe(each.limited);
          }

          if (each.refused !== undefined) {
            const found = undecodedAnswer(exit);

            expect(
              found?.cause,
              `${each.name}: what the Schema refused with is kept as the cause`,
            ).toBeDefined();
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 100 } },
  );
});

// G7. Plant: delete the method check ((k)'s POST reaches the stand-in); check the method after the first page ((k) sends one request).
describe("G7, only a GET is read as pages", () => {
  it.effect.prop(
    "a route that is not a GET, handed through a cast, dies with a defect naming the route when the stream runs, and nothing is sent",
    { drawn: oddDraws },
    ({ drawn }) =>
      Effect.gen(function* () {
        for (const each of writes(drawn.base, "r")) {
          // A cast past the types: the route and its input are what a caller who skipped them could hand over.
          const program: Effect.Effect<
            void,
            GitHub.GitHubError | GitHub.RateLimited,
            GitHub.GitHub
          > = untyped(Stream.runDrain(GitHub.pages(untyped(each.op), untyped(each.input))));

          const { exit, requests } = yield* observed(program, () => pageReply([]));

          expect(Exit.isFailure(exit), each.op.route).toBe(true);

          if (Exit.isFailure(exit)) {
            expect(Cause.hasDies(exit.cause), `${each.op.route}: a defect`).toBe(true);
            expect(rendered(exit), `${each.op.route}: it names the route`).toContain(each.op.route);
          }

          expect(requests, `${each.op.route}: nothing is sent`).toEqual([]);
        }
      }),
    { arbitrary: { seed: SEED, runs: 100 } },
  );
});

// G8. Plant: read every page into an array, then stream it ((l) sees m requests); ask for the next page as soon as one arrives
// ((l) sees n + 1).
describe("G8, a page is asked for only when it is pulled", () => {
  it.effect.prop(
    "taking n pages of a list of m gives n elements, and the stand-in saw exactly n requests",
    { drawn: takeDraws },
    ({ drawn }) =>
      Effect.gen(function* () {
        const taken = 1 + (drawn.take % (drawn.list.length - 1));

        const { exit, requests } = yield* observedWith(
          Stream.runCollect(Stream.take(GitHub.pages(ListCheckRuns, scripted), taken)),
          viaFake(fakeList(drawn.list)),
        );

        expect(Exit.isSuccess(exit)).toBe(true);

        if (Exit.isSuccess(exit)) {
          expect(exit.value, "n elements").toHaveLength(taken);
        }

        expect(requests, "one request for each page taken").toHaveLength(taken);
      }),
    { arbitrary: { seed: SEED, runs: 200 } },
  );
});

/**
 * A span ends the way `call`'s does: no events, a success with no value, a failure with an empty cause, so neither the decoded
 * page nor the failure, which can quote GitHub's answer, reaches tracing.
 */
const endsLikeACall = (label: string, span: Tracer.NativeSpan | undefined, failed: boolean) => {
  expect(span?.status._tag, `${label}: ended`).toBe("Ended");
  expect(span?.events, `${label}: no events`).toEqual([]);

  if (span?.status._tag === "Ended") {
    const ended = span.status.exit;

    expect(Exit.isFailure(ended), `${label}: ${failed ? "failed" : "succeeded"}`).toBe(failed);

    if (Exit.isSuccess(ended)) {
      expect(ended.value, `${label}: no value`).toBeUndefined();
    } else {
      expect(ended.cause.reasons, `${label}: no failure cause`).toEqual([]);
    }
  }
};

/** When a span ended, or `undefined` while it runs. */
const endTime = (span: Tracer.NativeSpan | undefined): bigint | undefined =>
  span?.status._tag === "Ended" ? span.status.endTime : undefined;

/**
 * The spans of a read cut at page `k`: the stream's span and k pages, pages before k a success, and page k and the stream's span
 * ending as `ends` says, the stream's span no earlier than page k.
 */
const checkCut = (
  label: string,
  spans: ReadonlyArray<Tracer.NativeSpan>,
  k: number,
  ends: "interrupted" | "failed",
  marker: string,
) => {
  expect(
    spans.map((span) => span.name),
    label,
  ).toEqual(["github.pages", ...Array.from({ length: k }, () => "github.call")]);

  const [root, ...children] = spans;
  const cut = children.at(-1);

  for (const [index, child] of children.slice(0, -1).entries()) {
    endsLikeACall(`${label}: page ${index + 1}`, child, false);
  }

  for (const [which, span] of [
    [`page ${k}`, cut],
    ["the stream's span", root],
  ] as const) {
    if (ends === "interrupted") {
      endsInterrupted(`${label}: ${which}`, span, marker);
    } else {
      endsLikeACall(`${label}: ${which}`, span, true);
    }
  }

  for (const span of spans) {
    expect(spanText(span), `${label}: a span holds the marker`).not.toContain(marker);
  }

  expect(
    endTime(root),
    `${label}: the stream's span ends no earlier than page ${k}`,
  ).toBeGreaterThanOrEqual(endTime(cut) ?? 0n);
};

/** The spans a stream made, read as the law of the spans needs them. */
const checkSpans = (
  label: string,
  spans: ReadonlyArray<Tracer.NativeSpan>,
  expected: {
    readonly calls: number;
    readonly failed: boolean;
    /** The page whose span failed, from 1; every other page's span succeeded. */
    readonly failedAt?: number;
    /** The status of each page's reply, where the page got one. */
    readonly statuses?: ReadonlyArray<number | undefined>;
  },
) => {
  expect(
    spans.map((span) => span.name),
    label,
  ).toEqual(["github.pages", ...Array.from({ length: expected.calls }, () => "github.call")]);

  const [root, ...children] = spans;

  expect(root?.status._tag, `${label}: the stream's span ended`).toBe("Ended");
  expect(root?.attributes.get("http.request.method"), label).toBe(ListCheckRuns.method);
  expect(root?.attributes.get("kalfa.github.operation"), label).toBe(ListCheckRuns.route);

  expect(
    root?.status._tag === "Ended" && Exit.isFailure(root.status.exit),
    `${label}: the stream's span ${expected.failed ? "failed" : "succeeded"}`,
  ).toBe(expected.failed);

  endsLikeACall(`${label}: the stream's span`, root, expected.failed);

  for (const [index, child] of children.entries()) {
    expect(child.status._tag, `${label}: page ${index + 1} ended`).toBe("Ended");
    expect(
      Option.getOrUndefined(child.parent)?.spanId,
      `${label}: page ${index + 1} is a child of the stream`,
    ).toBe(root?.spanId);
    expect(child.attributes.get("http.request.method"), label).toBe(ListCheckRuns.method);
    expect(child.attributes.get("kalfa.github.operation"), label).toBe(ListCheckRuns.route);
    expect(
      child.attributes.get("kalfa.github.page"),
      `${label}: page ${index + 1} knows its place`,
    ).toBe(index + 1);

    endsLikeACall(`${label}: page ${index + 1}`, child, expected.failedAt === index + 1);

    if (expected.statuses !== undefined && expected.statuses[index] !== undefined) {
      expect(child.attributes.get("http.response.status_code"), `${label}: page ${index + 1}`).toBe(
        expected.statuses[index],
      );
    }
  }
};

// G9. Plant: name each page's span `github.page`; run each page outside `Stream.withSpan`, so it has no parent; run `prepare` inside
// a page span ((n) has one child); annotate a page's span with the next link as `url.full` ((m)'s marker shows); put the page number
// in `kalfa.github.page` from 0; end a page's span with the page's own exit ((j)'s refused page keeps its GitHubError, (a)'s pages
// keep their value); end the stream's span with the stream's own exit ((j)'s and (n)'s root keeps the cause); end the stream's span
// with success when the stream fails (the stream's span succeeds); end the stream's span with the exit its scope closes with ((o)'s
// early stop keeps the pages taken, its downstream failure keeps the caller's error); end the stream's span at time 0, or at its
// start time ((w)'s list ends the root before its last page); end the stream's span interrupted for any failed scope exit ((o)'s
// downstream failure ends interrupted).
describe("G9, the spans", () => {
  it.effect.prop(
    "a stream ends one github.pages span and each page sent ends one github.call child with its place in the list; a failure at page k leaves k children, the k-th failed, and a failed stream span; refused input leaves no child; every span ends the way call's does, with no value and no failure cause; the stream's span ends no earlier than its last page; an early stop or a failure downstream ends the stream's span as a success with no value; a marker is in no span",
    { lists: pageLists, fails: failureDraws, odd: oddDraws, stop: takeDraws, step: between(1, 5) },
    ({ lists, fails, odd, stop, step }) =>
      Effect.gen(function* () {
        // The pages of a list over the fake, each answered `step` seconds later.
        const listed = yield* observedWith(
          Stream.runCollect(GitHub.pages(ListCheckRuns, runsInput(lists))),
          ticking(step, viaFake(fakeList(lists.list))),
        );

        expect(Exit.isSuccess(listed.exit)).toBe(true);

        checkSpans("a list", listed.spans, {
          calls: lists.list.length,
          failed: false,
          statuses: lists.list.map(() => 200),
        });

        const last = endTime(listed.spans.at(-1));

        expect(last, "the last page ends after 0").toBeGreaterThan(0n);
        expect(
          endTime(listed.spans[0]),
          "the list ends no earlier than its last page",
        ).toBeGreaterThanOrEqual(last ?? 0n);

        // A failure at page k.
        for (const each of failings(fails)) {
          const { exit, spans } = yield* observedWith(
            Stream.runDrain(scriptedPages()),
            failsAt(fails.k, each),
          );

          expect(Exit.isFailure(exit), each.name).toBe(true);

          checkSpans(each.name, spans, {
            calls: fails.k,
            failed: true,
            failedAt: fails.k,
            statuses: [...Array.from({ length: fails.k - 1 }, () => 200), each.reply?.status],
          });
        }

        // Input that is refused before anything is sent: no page span, and the stream's span fails.
        const refusals = [
          {
            name: "n: a path value that is `..`",
            program: GitHub.pages(ListCheckRuns, {
              params: { ...scripted.params, ref: ".." },
              query: scripted.query,
            }),
          },
          {
            name: "n: a blank path value",
            program: GitHub.pages(ListCheckRuns, {
              params: { ...scripted.params, ref: " " },
              query: scripted.query,
            }),
          },
          {
            name: "n: a query value a URL cannot carry",
            program: GitHub.pages(
              LoosePaged,
              untyped({ params: scripted.params, query: { per_page: null } }),
            ),
          },
        ];

        for (const each of refusals) {
          const { exit, requests, spans } = yield* observed(Stream.runDrain(each.program), () =>
            pageReply([]),
          );

          expect(refusedInput(exit, ListCheckRuns.route), each.name).toBe(true);
          expect(requests, `${each.name}: nothing was sent`).toEqual([]);
          checkSpans(each.name, spans, { calls: 0, failed: true });
        }

        // A marker put in the next link's path, its query values and its extra params, in a field the Schema does not read, and in a
        // header that cannot be read.
        const tag = markerText(odd.which, odd.base);
        const marked = `<https://api.github.com/${tag}/x?per_page=3&page=2&after=${tag}>; rel="next"; title="${tag}"`;

        const places = [
          { name: "m: a good link", header: marked },
          { name: "m: a bad link", header: `${marked}, junk${tag}` },
        ];

        for (const each of places) {
          const { spans, exit } = yield* observed(Stream.runDrain(scriptedPages()), (request) =>
            request.query["page"] === undefined
              ? { ...json({ check_runs: [], other: tag }), headers: { link: each.header } }
              : json({ check_runs: [], other: tag }),
          );

          for (const span of spans) {
            expect(spanText(span), `${each.name}: a span holds the marker`).not.toContain(tag);
          }

          expect(rendered(exit), `${each.name}: the failure renders the marker`).not.toContain(tag);
        }

        // A caller that stops early, or fails after a page arrived: the stream's span reports only the pages' own outcome, a success
        // with no value, and keeps neither a page the caller took nor the caller's own failure.
        const taken = 1 + (stop.take % (stop.list.length - 1));

        const stops = [
          {
            name: "o: taking n pages",
            program: Effect.asVoid(Stream.runCollect(Stream.take(scriptedPages(), taken))),
            fails: false,
          },
          {
            name: "o: reading the head",
            program: Effect.asVoid(Stream.runHead(scriptedPages())),
            fails: false,
          },
          {
            name: "o: a failure downstream of the pages",
            program: Stream.runDrain(
              scriptedPages().pipe(Stream.mapEffect(() => Effect.fail(tag))),
            ),
            fails: true,
          },
        ];

        for (const each of stops) {
          const { exit, spans } = yield* observedWith(each.program, viaFake(fakeList(stop.list)));

          expect(Exit.isFailure(exit), `${each.name}: the caller's own outcome`).toBe(each.fails);

          const root = spans.find((span) => span.name === "github.pages");

          endsLikeACall(`${each.name}: the stream's span`, root, false);

          for (const span of spans) {
            expect(spanText(span), `${each.name}: a span holds the marker`).not.toContain(tag);
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 100 } },
  );
});

// G13. Plant: end the stream's span from its own failure only, as before (an (s) read cut short ends the root a success); end the
// stream's span with the exit its scope closes with, as it is ((s)'s root keeps the fiber id); end the stream's span with an empty
// failure for every failure it caught ((t)'s root ends failed, not interrupted); take a cause with any interruption in it as an
// interruption ((u)'s page and root end interrupted).
describe("G13, an interrupted read", () => {
  it.effect.prop(
    "a read interrupted while page k waits, or whose page k reports only interruptions, gives the caller an interruption, and ends pages 1 to k-1 a success and page k and the stream's span interrupted, with no fiber id and no annotation, the stream's span no earlier than page k; a page k that reports an interruption with a defect ends both spans with an empty cause; a marker is in no span",
    { drawn: cutDraws },
    ({ drawn }) =>
      Effect.gen(function* () {
        const { k, step } = drawn;
        const { marker, only, mixed } = interruptions(drawn.interruption);

        // (s) The caller interrupts the read while page k's send waits.
        const asked = yield* Deferred.make<void>();
        const cut = yield* observedWith(
          Effect.gen(function* () {
            const reader = yield* Effect.forkChild(Stream.runDrain(scriptedPages()));

            yield* Deferred.await(asked);
            yield* Fiber.interrupt(reader);

            return yield* Fiber.await(reader);
          }),
          cutAt(k, step, asked),
        );

        assert(Exit.isSuccess(cut.exit), "s: the test ran");
        assert(Exit.isFailure(cut.exit.value), "s: the read did not finish");
        expect(Cause.hasInterruptsOnly(cut.exit.value.cause), "s: the caller's cause").toBe(true);
        checkCut("s", cut.spans, k, "interrupted", marker);

        // (t) Page k reports only interruptions; (u) it reports one with a defect.
        for (const [name, cause, ends] of [
          ["t: only interruptions", only, "interrupted"],
          ["u: an interruption and a defect", mixed, "failed"],
        ] as const) {
          const { exit, spans } = yield* observedWith(
            Stream.runDrain(scriptedPages()),
            cutAt(k, step, asked, cause),
          );

          assert(Exit.isFailure(exit), `${name}: the read failed`);
          expect(Cause.hasInterruptsOnly(exit.cause), `${name}: the caller's cause`).toBe(
            Cause.hasInterruptsOnly(cause),
          );
          expect(Cause.interruptors(exit.cause), `${name}: the caller's fiber ids`).toEqual(
            Cause.interruptors(cause),
          );
          checkCut(name, spans, k, ends, marker);
        }
      }),
    { arbitrary: { seed: SEED, runs: 100 } },
  );
});

// G10. Plant: set `per_page: 100` in `pages` when the caller gave none ((o)'s undeclared route sends one); overwrite the caller's
// `per_page` with 100 ((o)'s 7 becomes 100).
describe("G10, the page size is the caller's", () => {
  it.effect.prop(
    "every request of the stream carries exactly the per_page the caller gave, and a route that declares none sends none",
    { drawn: pageLists },
    ({ drawn }) =>
      Effect.gen(function* () {
        const sized = yield* observedWith(
          Stream.runDrain(GitHub.pages(ListCheckRuns, runsInput(drawn))),
          viaFake(fakeList(drawn.list)),
        );

        expect(Exit.isSuccess(sized.exit)).toBe(true);
        expect(sized.requests).toHaveLength(drawn.list.length);

        for (const request of sized.requests) {
          expect(
            String(request.query["per_page"]),
            "the caller's page size, as the link echoes it",
          ).toBe(String(drawn.perPage));
        }

        // A route that declares no `per_page`.
        const branches = GitHubTest.pages(
          ListBranchesUnsized,
          untyped(drawn.list.map((page) => page.map(({ name }) => ({ name })))),
        );

        const unsized = yield* observedWith(
          Stream.runDrain(
            GitHub.pages(ListBranchesUnsized, { params: { owner: drawn.owner, repo: drawn.repo } }),
          ),
          (request) => Effect.sync(() => branches.reply(request)),
        );

        expect(Exit.isSuccess(unsized.exit)).toBe(true);
        expect(unsized.requests).toHaveLength(drawn.list.length);

        for (const request of unsized.requests) {
          expect(Object.hasOwn(request.query, "per_page"), "no page size is made up").toBe(false);
        }
      }),
    { arbitrary: { seed: SEED, runs: 100 } },
  );
});

// G11. Plant: skip one comma only, with no loop ((p)'s `P, , N` fails); skip leading empties only ((p)'s between and trailing cases
// fail); accept a trailing comma only ((p)'s leading and between cases fail); stop reading at the first empty element as if the
// header ended ((p)'s `P, , N` has no next link); drop empties by splitting the header on commas ((p)'s comma query reads wrong);
// bound the run of empties to 8 ((p)'s drawn run past it fails).
describe("G11, empty list elements in the link header", () => {
  it.effect.prop(
    "a header with stray commas, leading, between links or trailing, any number in a row, reads as the same header without them: the request after the page carries exactly the next link's query, and a header with no next link ends the stream after its page",
    { drawn: linkDraws },
    ({ drawn }) =>
      Effect.gen(function* () {
        for (const each of emptyCases(drawn.base, drawn.page, drawn.at, drawn.run)) {
          const { exit, requests, elements } = yield* runPages((index) =>
            index === 0 ? pageReply([], each.header) : pageReply([]),
          );

          expect(Exit.isSuccess(exit), `${each.name}: the stream ends with success`).toBe(true);

          if (each.next === undefined) {
            expect(requests, `${each.name}: no next link, so one request`).toHaveLength(1);
            expect(elements, `${each.name}: one page`).toHaveLength(1);
          } else {
            expect(requests, `${each.name}: a next link, so a second request`).toHaveLength(2);
            expect(elements, `${each.name}: two pages`).toHaveLength(2);
            assert.deepStrictEqual(requests[1]?.query, queryRead(each.next), each.name);
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 100 } },
  );
});

// G12. Plant: keep `nextQuery` as on main ((r)'s `x[]` twice stays under `x[]`); strip `[]` but keep one value as a text ((r)'s `x[]`
// once); let the `[]` values replace the bare ones ((r)'s bare x then x[] loses the bare value); strip `[]` anywhere in the key
// ((r)'s `a[]b`); drop a value given twice ((r)'s `x[]` twice with the same value).
describe("G12, a list key in a next link", () => {
  it.effect.prop(
    "the request after a page whose next link holds x[] carries the list x, every value in the link's order, even one; a bare x beside an x[] is one list with it; a key with [] inside its name keeps its whole name",
    { drawn: linkDraws },
    ({ drawn }) =>
      Effect.gen(function* () {
        for (const each of listKeyCases(drawn.base, drawn.page, drawn.at)) {
          const { exit, requests } = yield* runPages((index) =>
            index === 0 ? pageReply([], each.header) : pageReply([]),
          );

          expect(Exit.isSuccess(exit), `${each.name}: the stream ends with success`).toBe(true);
          expect(requests, `${each.name}: a next link, so a second request`).toHaveLength(2);
          assert.deepStrictEqual(requests[1]?.query, each.query, each.name);
        }
      }),
    { arbitrary: { seed: SEED, runs: 60 } },
  );
});
