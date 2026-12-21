// R1 to R10 (ticket 1947): the live Layer remembers GET answers and asks GitHub whether they changed. Each law runs the real
// `GitHubLive.layer` over a scripted `fetch` (GitHubLive.wire.test-support.ts), so nothing reaches GitHub. Every row warms one
// stored answer, then changes one thing; rows that must not share serve the same tag with another body, so a wrong key shows as
// a wrong value. R11, the setting, is in Settings.test.ts and GitHubLive.types.test.ts.
import { beforeEach, expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Inspectable,
  Redacted,
  Schema,
  SchemaGetter,
  Stream,
} from "effect";

import {
  between,
  GetRepo,
  LooseQuery,
  spanText,
  untyped,
  word,
  Zen,
} from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import {
  callSpans,
  MARKER,
  readValues,
  readZen,
  reason,
  rememberedRuns,
  remembering,
  saved,
  scriptedReplies,
  STATUS,
  unchanged,
  boundSettings,
  unpaired,
} from "./GitHubLive.remembered.test-support.ts";
import { makeRequest, REPO_ANSWER, reply, send, showsAny } from "./GitHubLive.test-support.ts";
import { resetBounded, type Seen, validators, waitedLive } from "./GitHubLive.wire.test-support.ts";
import {
  app,
  atStart,
  bothTo,
  drawn,
  installation,
  issuedToken,
  keyAt,
  MINUTE,
  moveTo,
  readJwt,
  START,
} from "./Login.test-support.ts";
import { ListBranches } from "./Pages.test-support.ts";

beforeEach(resetBounded);

const draws = Arbitrary.all({
  marker: word,
  capacity: between(2, 5),
  pages: between(2, 4),
  size: between(1, 5),
});

/** A tag's opaque text made from a drawn word: only characters an entity tag may hold. */
const opaqueOf = (marker: string) => encodeURIComponent(marker).replace(/[^A-Za-z0-9]/gu, "_");

/** GitHub's own headers on a read, as a cloud session saw them in the plan step. */
const GITHUB_VARY =
  "Accept, Authorization, Cookie, X-GitHub-OTP,Accept-Encoding, Accept, X-Requested-With";

// R1. Plants: answer from the table without sending (the seen count drops); drop the `W/` (the weak row sends the strong
// spelling); store `*` or a list (their rows send a tag); ignore `no-store` (its row sends a tag); refuse GitHub's real `Vary`
// line with an allow-list (the saved branch's rule: GitHub's row sends no tag).
it.effect.prop(
  "R1 a repeated GET always reaches GitHub, and carries If-None-Match with the stored tag as received exactly when a usable answer is stored",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const text = `answer:${draw.marker}`;
      const opaque = opaqueOf(draw.marker);
      const tag = `"${opaque}"`;
      const read = readZen();

      // (a) Each valid spelling is sent back as received; a newer answer's tag replaces it; a tagless 2xx forgets it.
      for (const etag of [tag, `W/${tag}`, '""', `"left,${opaque}"`]) {
        const run = yield* remembering(
          Effect.all([read, read, read, read, read, Effect.exit(read)]),
          scriptedReplies(
            saved(text, etag),
            unchanged(),
            saved("new", tag),
            unchanged(),
            saved("tagless"),
            unchanged(),
          ),
        );

        expect(run.seen, etag).toHaveLength(6);
        expect(validators(run.seen), etag).toEqual([undefined, etag, etag, tag, tag, undefined]);

        const [first, again, newer, newerAgain, tagless, refused] = readValues(run);

        expect([first, again, newer, newerAgain, tagless], etag).toEqual([
          text,
          text,
          "new",
          "new",
          "tagless",
        ]);
        unpaired(refused);
      }

      // (j) Kept: GitHub's real headers, and a `no-store` inside a quoted directive value.
      for (const headers of [
        { vary: GITHUB_VARY, "cache-control": "private, max-age=60, s-maxage=60" },
        { "cache-control": 'private="name, no-store, other"' },
        { vary: "Accept, X-Unknown" },
      ]) {
        const run = yield* remembering(
          Effect.all([read, read]),
          scriptedReplies(saved(text, tag, headers), unchanged()),
        );

        expect(validators(run.seen), JSON.stringify(headers)).toEqual([undefined, tag]);
        expect(readValues(run)).toEqual([text, text]);
      }

      // (a, j) Not kept: no tag, a tag that is not one valid entity tag, a partial answer, `no-store`, `Vary: *`, a 4xx.
      for (const first of [
        saved(text),
        saved(text, "*"),
        saved(text, `${tag}, "other"`),
        saved(text, opaque),
        saved(text, '"with space"'),
        saved(text, '"tab\there"'),
        saved(text, '"bad"quote"'),
        saved(text, tag, {}, 206),
        saved(text, tag, { "cache-control": "private, NO-STORE" }),
        saved(text, tag, { "cache-control": "no-store" }),
        saved(text, tag, { vary: "*" }),
        saved(text, tag, { vary: "Accept, *" }),
        saved(text, tag, {}, 404),
      ]) {
        const run = yield* remembering(
          Effect.all([Effect.exit(read), Effect.exit(read)]),
          scriptedReplies(first, unchanged()),
        );

        expect(run.seen).toHaveLength(2);
        expect(validators(run.seen)).toEqual([undefined, undefined]);
        unpaired(readValues(run)[1]);
      }
    }),
  rememberedRuns,
);

// R9. Plants: clear the entry on any non-2xx (the next read sends no tag); store a 4xx that has an ETag (the next read sends
// `"bad"`); give a remembered answer in place of a rate limit (the 429 row succeeds).
it.effect.prop(
  "R9 a failure neither stores nor clears: the next GET still carries the stored tag, and the failure reads as it does today",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const text = `answer:${draw.marker}`;
      const tag = `"${opaqueOf(draw.marker)}"`;
      const read = readZen();

      for (const [failed, tagOfFailure] of [
        [saved("{}", '"bad"', {}, 404), "ClientError"],
        [saved("{}", '"bad"', {}, 500), "ServerError"],
        ["fails", "Unavailable"],
        [saved("{}", '"bad"', { "retry-after": "2" }, 429), "RateLimited"],
        [
          reply(
            new ReadableStream({
              start: (controller) => controller.error(new Error("incomplete reply")),
            }),
            200,
            { etag: '"bad"' },
          ),
          "Unavailable",
        ],
      ] as const) {
        const run = yield* remembering(
          Effect.all([read, Effect.exit(read), read]),
          scriptedReplies(saved(text, tag), failed, unchanged()),
        );

        expect(validators(run.seen), tagOfFailure).toEqual([undefined, tag, tag]);

        const [first, refused, last] = readValues(run);

        expect([first, last]).toEqual([text, text]);
        expect(reason(refused)?._tag).toBe(tagOfFailure);
      }
    }),
  rememberedRuns,
);

// R2. Plants: give back the earlier decoded value (the counted decode runs once, and the refusing Schema succeeds); decode the
// 304's empty body (every JSON read fails); report the stored status as 200 when it was 204 (the 204 route refuses it); drop the
// stored `link` (the second traversal stops at page 1); give a remembered 204 as a 200 (the body-less route decodes ""); ignore a `link` the 304 sent (the fourth traversal never reaches the new
// tail); take the 304's `content-length` (the reply's header is 0); freshen a late 304 from the headers its send took, not the
// current entry's (the race row's late read and the read after it get the old `link`).
it.effect.prop(
  "R2 a paired 304 reads exactly as a fresh 2xx with the remembered body would: same value or refusal, same status checks, same link paging",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const tag = '"read"';
      const input = { params: { owner: draw.marker, repo: "r" } };
      const body = JSON.stringify({ ...REPO_ANSWER, full_name: draw.marker });
      const id = GitHub.route(GetRepo.route, { success: Schema.Struct({ id: Schema.Int }) });
      const name = GitHub.route(GetRepo.route, {
        success: Schema.Struct({ full_name: Schema.String }),
      });
      const strict = GitHub.route(GetRepo.route, {
        success: Schema.Struct({ id: Schema.Int.check(Schema.isLessThan(0)) }),
      });
      const text = GitHub.route(GetRepo.route, { body: "text", success: Schema.String });
      let decodes = 0;
      const counted = GitHub.route(GetRepo.route, {
        body: "text",
        success: Schema.String.pipe(
          Schema.decodeTo(Schema.String, {
            decode: SchemaGetter.transformEffect((value: string) =>
              Effect.sync(() => `${++decodes}:${value}`),
            ),
            encode: SchemaGetter.passthrough(),
          }),
        ),
      });
      const program = Effect.all([
        GitHub.call(id, input),
        GitHub.call(name, input),
        GitHub.call(text, input),
        GitHub.call(counted, input),
        Effect.exit(GitHub.call(strict, input)),
      ]);

      // (d) Each reader of one remembered answer, compared with the same reader of a fresh one.
      const fresh = yield* remembering(program, () => saved(body));

      decodes = 0;

      const remembered = yield* remembering(program, (_seen, index) =>
        index === 0 ? saved(body, tag) : unchanged(),
      );

      expect(validators(remembered.seen)).toEqual([undefined, tag, tag, tag, tag]);

      const results = (run: typeof fresh) => {
        const [one, two, three, four, refused] = readValues(run);

        return [one, two, three, four, reason(refused)];
      };

      expect(results(remembered)).toEqual(results(fresh));
      expect(results(remembered).slice(0, 4)).toEqual([
        { id: REPO_ANSWER.id },
        { full_name: draw.marker },
        body,
        `1:${body}`,
      ]);
      expect(results(remembered)[4]).toMatchObject({ _tag: "Undecodable", side: "answer" });
      expect(decodes, "the counted Schema decodes the remembered body again").toBe(1);

      // (d) A remembered 204 for a route that wants 204, and a remembered 201 for a route that wants 200.
      const star = GitHub.route("GET /user/starred/{owner}/{repo}", { successStatus: 204 });
      const empty = yield* remembering(
        Effect.all([GitHub.call(star, input), GitHub.call(star, input)]),
        scriptedReplies(reply(null, 204, { etag: tag }), unchanged()),
      );

      expect(validators(empty.seen)).toEqual([undefined, tag]);
      expect(readValues(empty)).toEqual([undefined, undefined]);

      const status = GitHub.route(GetRepo.route, {
        body: "text",
        success: Schema.String,
        successStatus: 200,
      });
      const statuses = yield* remembering(
        Effect.all([
          GitHub.call(text, input),
          Effect.exit(GitHub.call(status, input)),
          Effect.exit(GitHub.call(status, input)),
        ]),
        scriptedReplies(saved(body, tag, {}, 201), unchanged(), saved(body, undefined, {}, 201)),
      );

      expect(validators(statuses.seen)).toEqual([undefined, tag, tag]);

      const [, rememberedStatus, freshStatus] = readValues(statuses);

      expect(reason(rememberedStatus)).toEqual(reason(freshStatus));
      expect(reason(rememberedStatus)).toMatchObject({
        _tag: "Undecodable",
        side: "answer",
        message: "unexpected GitHub success status",
      });

      // (d) A route whose 204 carries no body beside a 200 that does: a remembered 204 reads as none, a remembered 200 as some.
      const punchCard = GitHub.route("GET /repos/{owner}/{repo}/stats/punch_card", {
        success: Schema.Array(Schema.Tuple([Schema.Number, Schema.Number, Schema.Number])),
        bodiless: [204],
      });
      const counts = [[0, draw.size, draw.pages]];

      for (const first of [
        () => saved(JSON.stringify(counts), tag),
        () => reply(null, 204, { etag: tag }),
      ]) {
        const fresh = yield* remembering(GitHub.call(punchCard, input), first);
        const again = yield* remembering(
          Effect.all([GitHub.call(punchCard, input), GitHub.call(punchCard, input)]),
          scriptedReplies(first(), unchanged()),
        );

        expect(validators(again.seen)).toEqual([undefined, tag]);
        expect(readValues(again)).toEqual([readValues(fresh), readValues(fresh)]);
      }

      // (k) The reply the service gives for a paired 304: the stored status and body, the headers freshened by the 304's,
      // except the ones that describe the stored body.
      const request = makeRequest({
        method: "GET",
        path: "/repos/o/r",
        auth: GitHub.Auth.Token({ token: Redacted.make("ghp_mock") }),
      });
      const link = '<https://api.github.com/repositories/1?page=2>; rel="next"';
      const newLink = '<https://api.github.com/repositories/1?page=3>; rel="next"';
      const replies = yield* remembering(
        Effect.all([send(request), send(request), send(request)]),
        scriptedReplies(
          saved(body, tag, {
            "content-type": "application/json",
            "x-ratelimit-remaining": "10",
            link,
          }),
          unchanged({ "x-ratelimit-remaining": "9", "content-length": "0", etag: tag }),
          unchanged({ "x-ratelimit-remaining": "8", link: newLink }),
        ),
      );
      const [first, second, third] = readValues(replies);

      expect(validators(replies.seen)).toEqual([undefined, tag, tag]);
      expect([second.status, second.body, third.status, third.body]).toEqual([
        200,
        body,
        200,
        body,
      ]);
      expect([first.remembered, second.remembered, third.remembered]).toEqual([
        undefined,
        true,
        true,
      ]);
      expect(second.headers).toMatchObject({
        "content-type": "application/json",
        "x-ratelimit-remaining": "9",
        link,
        etag: tag,
      });
      expect(second.headers["content-length"]).toBe(first.headers["content-length"]);
      expect(third.headers).toMatchObject({ "x-ratelimit-remaining": "8", link: newLink });

      // (k) Two sends of the same stored answer out at once: the one answered first freshens the entry, so the late one starts
      // from the entry's newer headers, not the ones it took, and the table keeps them.
      const waiting = yield* Deferred.make<void>();
      const complete = yield* Deferred.make<Response>();
      const racing = yield* remembering(
        Effect.gen(function* () {
          yield* send(request);

          const held = yield* Effect.forkChild(send(request));

          yield* Deferred.await(waiting);

          const answered = yield* send(request);

          yield* Deferred.succeed(complete, unchanged());

          const late = yield* Fiber.join(held);
          const after = yield* send(request);

          return [answered, late, after] as const;
        }),
        (_seen, index) =>
          index === 1
            ? Effect.runPromise(
                Deferred.succeed(waiting, undefined).pipe(Effect.andThen(Deferred.await(complete))),
              )
            : index === 0
              ? saved(body, tag, { link })
              : index === 2
                ? unchanged({ link: newLink })
                : unchanged(),
      );

      expect(validators(racing.seen)).toEqual([undefined, tag, tag, tag]);
      expect(readValues(racing).map((each) => [each.remembered, each.headers.link])).toEqual([
        [true, newLink],
        [true, newLink],
        [true, newLink],
      ]);

      // (f) Pages: each page has its own tag; a 304 with no link keeps the stored one; a 304 with a changed link is followed.
      const { pages, size } = draw;
      const newTail = pages + 1;
      const pageLink = (page: number) =>
        `<https://api.github.com/repositories/42/branches?per_page=${size}&page=${page}>; rel="next"`;
      const tags = (page: number, revision = 0) => `W/"${page}-${revision}"`;
      const pageText = (page: number, revision = 0) => `${draw.marker}:${page}:${revision}`;
      const answerPage = (page: number, revision = 0) =>
        saved(
          JSON.stringify([{ name: pageText(page, revision) }]),
          tags(page, revision),
          page >= pages ? {} : { link: pageLink(page + 1) },
        );
      const traversal = Stream.runCollect(
        GitHub.pages(ListBranches, { ...input, query: { per_page: size } }),
      );
      const sequence = Array.from({ length: pages }, (_, n) => n + 1);
      const pageRun = yield* remembering(
        Effect.all([traversal, traversal, traversal, traversal, traversal]),
        scriptedReplies(
          ...sequence.map((n) => answerPage(n)),
          ...sequence.map((n) => (n === 2 ? answerPage(n, 1) : unchanged())),
          ...sequence.map(() => unchanged()),
          unchanged({ link: pageLink(newTail) }),
          answerPage(newTail),
          unchanged(),
          unchanged(),
        ),
      );

      expect(validators(pageRun.seen)).toEqual([
        ...sequence.map(() => undefined),
        ...sequence.map((n) => tags(n)),
        ...sequence.map((n) => tags(n, n === 2 ? 1 : 0)),
        tags(1),
        undefined,
        tags(1),
        tags(newTail),
      ]);
      expect(pageRun.seen.map(({ url }) => new URL(url).search)).toEqual(
        [...sequence, ...sequence, ...sequence, 1, newTail, 1, newTail].map(
          (n) => `?per_page=${size}${n === 1 ? "" : `&page=${n}`}`,
        ),
      );
      expect(readValues(pageRun)).toEqual(
        [sequence, sequence, sequence, [1, newTail], [1, newTail]].map((list, index) =>
          list.map((n) => [{ name: pageText(n, index > 0 && n === 2 ? 1 : 0) }]),
        ),
      );
    }),
  rememberedRuns,
);

// R3. Plants: compare the full spellings (the saved branch's rule: GitHub's strong 304 after a weak 200 is refused, and so is
// the weak 304 after a strong 200); ignore the 304's tag (the other-tag rows pair); keep the stored spelling after a paired 304
// that spells the tag another way (the third read sends the old spelling).
it.effect.prop(
  "R3 a 304 pairs under the weak comparison only: either side may be weak, the opaque text must be equal, and a paired 304's own spelling is the tag the next read sends",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const opaque = opaqueOf(draw.marker);
      const strong = `"${opaque}"`;
      const weak = `W/${strong}`;
      const other = `"${opaque}x"`;
      const read = readZen();

      for (const [stored, answered, pairs] of [
        [weak, strong, true],
        [strong, weak, true],
        [weak, weak, true],
        [strong, strong, true],
        [strong, undefined, true],
        [strong, other, false],
        [weak, `W/${other}`, false],
        [weak, other, false],
        [strong, `${strong}, ${other}`, false],
        [strong, "*", false],
        [strong, opaque, false],
      ] as const) {
        const name = `${stored} then ${String(answered)}`;
        const run = yield* remembering(
          Effect.all([read, Effect.exit(read), Effect.exit(read)]),
          scriptedReplies(
            saved(`stored:${draw.marker}`, stored),
            unchanged(answered === undefined ? {} : { etag: answered }),
            unchanged(),
          ),
        );

        expect(validators(run.seen), name).toEqual([
          undefined,
          stored,
          pairs ? (answered ?? stored) : stored,
        ]);

        const [, second] = readValues(run);

        if (pairs) {
          expect(second, name).toEqual(Exit.succeed(`stored:${draw.marker}`));
        } else {
          unpaired(second);
        }
      }
    }),
  rememberedRuns,
);

// R4. Plants: pair only with the entry stored now (the evicted, replaced and forgotten rows fail as Undecodable); pair with
// whatever is stored now when the tags match (the same-tag replacement row gives the new body); compare the 304's tag with the
// stored entry's tag in place of the sent one (the new-tag row fails); write the taken answer back on a late 304 (the evicted
// and forgotten rows' next read sends the tag, the same-tag row's next read gives the old body); skip the tag check when the
// entry is gone (the other-tag row pairs); send again without the tag (each unpaired row sees two exchanges for its read); mark
// only a pairing with the current entry (the late rows' spans lack the marker).
it.effect.prop(
  "R4 a 304 pairs with the answer its own send took, even when the table replaced, forgot or let go of it while the request was out, and changes nothing stored; a 304 to no tag or to another tag fails as GitHubError Undecodable on the answer side, after one exchange, with no marker",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const etag = `"${opaqueOf(draw.marker)}"`;
      const newer = `"${opaqueOf(draw.marker)}n"`;
      const read = readZen();

      for (const [name, prefix, next, sent, answer] of [
        ["cold", [], read, undefined, unchanged()],
        ["another selection", [saved("other", etag)], readZen("ghp_other"), undefined, unchanged()],
        ["tagless replacement", [saved("old", etag), saved("new")], read, undefined, unchanged()],
        ["wrong tag", [saved("old", etag)], read, etag, unchanged({ etag: '"other"' })],
        ["invalid tag", [saved("old", etag)], read, etag, unchanged({ etag: `${etag}, "other"` })],
      ] as const) {
        const run = yield* remembering(
          Effect.andThen(Effect.all(prefix.map(() => read)), Effect.exit(next)),
          scriptedReplies(...prefix, answer),
        );

        expect(run.seen, name).toHaveLength(prefix.length + 1);
        expect(validators(run.seen).at(-1), name).toBe(sent);
        unpaired(readValues(run));
        expect(callSpans(run).at(-1)?.attributes.get(STATUS), name).toBe(304);
        expect(callSpans(run).at(-1)?.attributes.has(MARKER), name).toBe(false);
      }

      // (e) The table changes while the request is out: the stand-in holds the held read's reply on a Deferred. Each row warms
      // `old` under the tag (but the first), sends the held read, makes one read meanwhile, lets the held read's 304 arrive, then
      // reads the selection once more; that last read is answered with a 304 with no tag of its own.
      for (const [changed, warm, meanwhile, meanwhileReply, late, held, after] of [
        ["sent no tag", false, read, saved("old", etag), etag, "unpaired", [etag, "old"]],
        [
          "evicted",
          true,
          readZen("ghp_other"),
          saved("other", etag),
          etag,
          "old",
          [undefined, undefined],
        ],
        ["replaced, same tag", true, read, saved("new", etag), etag, "old", [etag, "new"]],
        ["replaced, new tag", true, read, saved("new", newer), etag, "old", [newer, "new"]],
        ["forgotten", true, read, saved("new"), etag, "old", [undefined, undefined]],
        [
          "replaced, the 304 names another tag",
          true,
          read,
          saved("new", etag),
          '"other"',
          "unpaired",
          [etag, "new"],
        ],
      ] as const) {
        const waiting = yield* Deferred.make<void>();
        const complete = yield* Deferred.make<Response>();
        const heldAt = warm ? 1 : 0;
        const program = Effect.gen(function* () {
          if (warm) {
            yield* read;
          }

          const pending = yield* Effect.forkChild(Effect.exit(read));

          yield* Deferred.await(waiting);
          yield* meanwhile;
          yield* Deferred.succeed(complete, unchanged({ etag: late }));

          const heldExit = yield* Fiber.join(pending);
          const nextExit = yield* Effect.exit(read);

          return [heldExit, nextExit] as const;
        });
        const replies = [
          ...(warm ? [saved("old", etag)] : []),
          undefined,
          meanwhileReply,
          unchanged(),
        ];
        const run = yield* remembering(
          program,
          (_seen, index) =>
            index === heldAt
              ? Effect.runPromise(
                  Deferred.succeed(waiting, undefined).pipe(
                    Effect.andThen(Deferred.await(complete)),
                  ),
                )
              : (replies[index] ?? unchanged()),
          { env: { DEMO_GITHUB_REMEMBERED_ANSWERS: "1" } },
        );
        const [heldExit, nextExit] = readValues(run);
        const [nextTag, nextValue] = after;

        expect(validators(run.seen), changed).toEqual([
          ...(warm ? [undefined, etag] : [undefined]),
          warm && meanwhile === read ? etag : undefined,
          nextTag,
        ]);
        expect(run.seen, changed).toHaveLength(replies.length);

        const heldSpan = callSpans(run)[heldAt];

        expect(heldSpan?.attributes.get(STATUS), changed).toBe(304);

        if (held === "unpaired") {
          unpaired(heldExit);
          expect(heldSpan?.attributes.has(MARKER), changed).toBe(false);
        } else {
          expect(heldExit, changed).toEqual(Exit.succeed(held));
          expect(heldSpan?.attributes.get(MARKER), changed).toBe(true);
        }

        if (nextValue === undefined) {
          unpaired(nextExit);
        } else {
          expect(nextExit, changed).toEqual(Exit.succeed(nextValue));
        }
      }
    }),
  rememberedRuns,
);

const textQuery = (accept?: string, reversed = false) =>
  GitHub.route(LooseQuery.route, {
    body: "text",
    success: Schema.String,
    query: untyped(
      reversed
        ? { other: Schema.optionalKey(Schema.Unknown), filter: Schema.optionalKey(Schema.Unknown) }
        : { filter: Schema.optionalKey(Schema.Unknown), other: Schema.optionalKey(Schema.Unknown) },
    ),
    ...(accept === undefined ? {} : { accept }),
  });

// R5. Plants: key by the route template (the path row shares); key by `wire.queryKey`, which sorts keys (the query-order row
// shares); leave out the query (the value rows share) or the Accept (the media-type row shares); keep one table for every
// Layer built (the second Layer sends a tag).
it.effect.prop(
  "R5 a stored answer serves only its own wire target and Accept, within one built Layer",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const tag = '"same"';
      const params = { owner: draw.marker, repo: "r", ref: "main" };
      const value = `${draw.marker} +&=%/#?`;
      const read = textQuery();
      const call = (query: unknown, op = read, p = params) =>
        GitHub.call(op, { params: p, query: untyped(query) });

      for (const [name, first, second, shares] of [
        [
          "path",
          call({ filter: value }),
          call({ filter: value }, read, { ...params, ref: "other" }),
          false,
        ],
        ["escaped value", call({ filter: value }), call({ filter: `${value}+` }), false],
        ["scalar and one-item list", call({ filter: value }), call({ filter: [value] }), false],
        [
          "list order",
          call({ filter: [value, "other"] }),
          call({ filter: ["other", value] }),
          false,
        ],
        [
          "query order",
          call({ filter: value, other: "other" }),
          call({ other: "other", filter: value }, textQuery(undefined, true)),
          false,
        ],
        [
          "media type",
          call({ filter: value }),
          call({ filter: value }, textQuery("application/vnd.github.raw+json")),
          false,
        ],
        [
          "the default media type, named",
          call({ filter: value }),
          call({ filter: value }, textQuery("application/vnd.github+json")),
          true,
        ],
        ["an empty list and no key", call({}), call({ filter: [] }), true],
      ] as const) {
        const run = yield* remembering(
          Effect.all([first, second, first]),
          scriptedReplies(saved("one", tag), shares ? unchanged() : saved("two", tag), unchanged()),
        );

        expect(validators(run.seen), name).toEqual([undefined, shares ? tag : undefined, tag]);
        expect(readValues(run), name).toEqual(["one", shares ? "one" : "two", "one"]);
      }

      // Two Layers built over the same script: the second starts with nothing remembered.
      const script = scriptedReplies(saved("one", tag), unchanged());
      const once = yield* remembering(Effect.all([readZen(), readZen()]), script);
      const twice = yield* remembering(Effect.exit(readZen()), (_seen, index) =>
        index === 0 ? saved("fresh", tag) : unchanged(),
      );

      expect(validators(once.seen)).toEqual([undefined, tag]);
      expect(validators(twice.seen)).toEqual([undefined]);
      expect(readValues(twice)).toEqual(Exit.succeed("fresh"));
    }),
  rememberedRuns,
);

/** A token the header check takes, made from a drawn word. */
const tokenOf = (marker: string) => `ghp_a${opaqueOf(marker)}`;

// An installation token's answer, good for an hour from auth-app's `Date`.
const tokenAt = (token: string) =>
  reply(
    JSON.stringify({
      token,
      expires_at: new Date(Date.now() + 60 * MINUTE).toISOString(),
      repository_selection: "all",
    }),
    201,
  );

// R6. Plants: leave the bearer out of the key (the other-token rows send a tag); key by the `Redacted` object (the equal-text
// row sends none); remember a `singleAttempt` send (the read after it sends a tag); take the bearer before the login renews it
// (the renewed-token resend sends the old tag).
it.effect.prop(
  "R6 a stored answer serves only the credential it was fetched with: the token on each try decides, equal token text shares, and a singleAttempt send remembers nothing",
  { draw: draws, login: drawn, age: between(50, 58) },
  ({ draw, login, age }) =>
    Effect.gen(function* () {
      const tag = '"same"';
      const first = tokenOf(draw.marker);
      const second = `${first}b`;
      const anonymous = GitHub.call(Zen, {});

      // (c) The login's token, a call's own other token, the login's text as a call's token, and an `auth: "none"` route.
      const run = yield* remembering(
        Effect.all([
          readZen(),
          readZen(second),
          readZen(first),
          anonymous,
          readZen(second),
          anonymous,
        ]),
        scriptedReplies(
          saved("login", tag),
          saved("own", tag),
          unchanged(),
          saved("anonymous", tag),
          unchanged(),
          unchanged(),
        ),
        { login: first },
      );

      expect(validators(run.seen)).toEqual([undefined, undefined, tag, undefined, tag, tag]);
      expect(run.seen.map((each) => each.headers.authorization)).toEqual([
        `Bearer ${first}`,
        `Bearer ${second}`,
        `Bearer ${first}`,
        undefined,
        `Bearer ${second}`,
        undefined,
      ]);
      expect(readValues(run)).toEqual(["login", "own", "login", "anonymous", "own", "anonymous"]);

      // Two Redacted made from the same text share; another text does not.
      const own = yield* remembering(
        Effect.all([readZen(first), readZen(second), readZen(first)]),
        scriptedReplies(saved("one", tag), saved("two", tag), unchanged()),
      );

      expect(validators(own.seen)).toEqual([undefined, undefined, tag]);
      expect(readValues(own)).toEqual(["one", "two", "one"]);

      // A singleAttempt send is neither conditional nor stored.
      const single = {
        ...makeRequest({
          method: "GET",
          path: "/zen",
          route: "GET /zen",
          auth: GitHub.Auth.Token({ token: Redacted.make(first) }),
        }),
        singleAttempt: true,
      };
      const once = yield* remembering(
        Effect.all([send(single), send(single), Effect.exit(readZen(first))]),
        scriptedReplies(saved("single", tag), saved("single", tag), unchanged()),
      );

      expect(validators(once.seen)).toEqual([undefined, undefined, undefined]);
      unpaired(readValues(once)[2]);

      // The App's JWT: signed per call, so the signing second is held fixed and both App reads send the same bearer.
      const pair = keyAt(login.key);
      const asApp = yield* atStart(
        remembering(
          Effect.all([readZen(), readZen(second), readZen()]),
          scriptedReplies(
            reply(JSON.stringify({ id: login.appId })),
            saved("app", tag),
            saved("own", tag),
            unchanged(),
          ),
          { login: "", as: app(login, pair.privatePem) },
        ),
      );
      const auth = asApp.seen.map((each) => each.headers.authorization);

      expect(readJwt(auth[1]?.slice(7) ?? "", pair.publicPem)?.verified).toBe(true);
      expect(auth.slice(2)).toEqual([`Bearer ${second}`, auth[1]]);
      expect(validators(asApp.seen)).toEqual([undefined, undefined, undefined, tag]);
      expect(readValues(asApp)).toEqual(["app", "own", "app"]);

      // An installation's token runs out while a read waits out a limit: the resend goes with the new token, and no tag.
      const renewed = yield* atStart(
        Effect.gen(function* () {
          const firstToken = issuedToken(login.appId, 0);
          const secondToken = issuedToken(login.appId, 1);
          const repo = GitHub.call(GetRepo, { params: { owner: "o", repo: "r" } });
          const reset = Math.floor(START / 1000) + (age + 12) * 60;
          let asks = 0;
          let reads = 0;

          const waited = yield* waitedLive(
            Effect.gen(function* () {
              yield* repo;
              yield* bothTo(age * MINUTE);

              return yield* repo;
            }),
            {
              login: "",
              as: installation(login, pair.privatePem),
              longestWait: "15 minutes",
              settings: yield* boundSettings({}, { longestWait: "15 minutes" }),
            },
            (seen) => {
              if (seen.url.endsWith("/access_tokens")) {
                asks += 1;

                return tokenAt(asks === 1 ? firstToken : secondToken);
              }

              reads += 1;

              return reads === 2
                ? reply("{}", 403, {
                    "x-ratelimit-remaining": "0",
                    "x-ratelimit-reset": String(reset),
                  })
                : saved(JSON.stringify(REPO_ANSWER), '"installation"');
            },
            (millis) => moveTo(Date.now() - START + millis),
          );

          return {
            waited,
            reads: waited.sent
              .map(({ request }) => request as Seen)
              .filter((each) => !each.url.endsWith("/access_tokens")),
            firstToken,
            secondToken,
          };
        }),
      );

      expect(Exit.isSuccess(renewed.waited.exit)).toBe(true);
      expect(renewed.reads.map((each) => each.headers.authorization)).toEqual([
        `Bearer ${renewed.firstToken}`,
        `Bearer ${renewed.firstToken}`,
        `Bearer ${renewed.secondToken}`,
      ]);
      expect(validators(renewed.reads)).toEqual([undefined, '"installation"', undefined]);
    }),
  rememberedRuns,
);

/**
 * Warms `capacity` answers (one at 0), each under its own token, then reads the first again: a 304 that must not move it, or,
 * with `replace`, a fresh 200 that moves it to the back. One more answer then pushes out the oldest stored one.
 */
const checkBound = (capacity: number, env: Readonly<Record<string, string>>, replace: boolean) =>
  Effect.gen(function* () {
    const get = (index: number) => readZen(`ghp_bound${index}`);
    const tag = (index: number) => `"tag-${index}"`;
    const warm = Array.from({ length: Math.max(capacity, 1) }, (_, index) => get(index));
    const evicted = replace ? 1 : 0;
    const survivor = replace ? 0 : 1;
    const run = yield* remembering(
      Effect.all([
        ...warm,
        get(0),
        get(warm.length),
        Effect.exit(get(evicted)),
        Effect.exit(get(survivor)),
      ]),
      (_seen, index) => {
        if (index < warm.length) {
          return saved(`answer-${index}`, tag(index));
        }

        if (index === warm.length) {
          return replace || capacity === 0 ? saved("replacement", tag(0)) : unchanged();
        }

        return index === warm.length + 1 ? saved("extra", tag(warm.length)) : unchanged();
      },
      { env },
    );

    expect(validators(run.seen), `${capacity}`).toEqual([
      ...warm.map(() => undefined),
      capacity === 0 ? undefined : tag(0),
      undefined,
      undefined,
      capacity === 0 ? undefined : tag(survivor),
    ]);

    const values = readValues(run);
    const gone = values.at(-2);
    const kept = values.at(-1);

    if (!Exit.isExit(gone) || !Exit.isExit(kept)) {
      throw new Error("expected the two probes");
    }

    unpaired(untyped(gone));

    if (capacity === 0) {
      unpaired(untyped(kept));
    } else {
      expect(kept, `${capacity}`).toEqual(
        Exit.succeed(replace ? "replacement" : capacity === 1 ? "extra" : "answer-1"),
      );
    }
  });

// R7. Plants: hard-code 500 (the small bounds keep too many); move an entry on a 304 (the least recently read leaves, so the
// first answer survives); keep one at 0; evict at `size >= capacity` or `size > capacity + 1`; set a replaced entry in place
// without moving it (the replace rows push out the replacement).
it.effect.prop(
  "R7 the table holds at most github.remembered-answers answers, and the oldest stored answer leaves first",
  { capacity: between(0, 5) },
  ({ capacity }) =>
    Effect.gen(function* () {
      const env = { DEMO_GITHUB_REMEMBERED_ANSWERS: String(capacity) };

      yield* checkBound(capacity, env, false);

      if (capacity > 1) {
        yield* checkBound(capacity, env, true);
      }
    }),
  rememberedRuns,
);

it.effect("R7 scenario: the real settings group's default bound is 500", () =>
  checkBound(500, {}, false),
);

// R8. Plants: check only the last hop's method (the 303 row's GET hop is stored); store any reply with an ETag (the write rows
// change the GET's tag); let followRedirects copy the tag to hop two (the same-origin rows send it twice); store the hopped 200
// under the first URL (the next read of the first URL sends `"redirect"`).
it.effect.prop(
  "R8 no write is conditional, stored or answered from the table; only the first hop carries the tag, and a hopped answer is never stored or paired",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const tag = '"warm"';
      const params = { owner: draw.marker, repo: "r", issue_number: 42, comment_id: 42 };
      const writes = [
        [
          GitHub.route("GET /repos/{owner}/{repo}/issues"),
          GitHub.call(
            GitHub.route("POST /repos/{owner}/{repo}/issues", {
              payload: Schema.Struct({ title: Schema.String }),
            }),
            { params, payload: { title: draw.marker } },
          ),
          "POST",
        ],
        [
          GitHub.route("GET /user/starred/{owner}/{repo}"),
          GitHub.call(GitHub.route("PUT /user/starred/{owner}/{repo}"), { params }),
          "PUT",
        ],
        [
          GitHub.route("GET /repos/{owner}/{repo}/issues/{issue_number}"),
          GitHub.call(GitHub.route("PATCH /repos/{owner}/{repo}/issues/{issue_number}"), {
            params,
          }),
          "PATCH",
        ],
        [
          GitHub.route("GET /repos/{owner}/{repo}/issues/comments/{comment_id}"),
          GitHub.call(GitHub.route("DELETE /repos/{owner}/{repo}/issues/comments/{comment_id}"), {
            params,
          }),
          "DELETE",
        ],
      ] as const;

      for (const [get, write, method] of writes) {
        const read = GitHub.call(get, { params });
        const run = yield* remembering(
          Effect.all([read, write, write, Effect.exit(write), read]),
          scriptedReplies(
            reply(null, 204, { etag: tag }),
            reply(null, 204, { etag: '"write"' }),
            reply(null, 204, { etag: '"write"' }),
            unchanged(),
            unchanged(),
          ),
        );

        expect(run.seen.map((entry) => entry.method)).toEqual([
          "GET",
          method,
          method,
          method,
          "GET",
        ]);
        expect(new Set(run.seen.map((entry) => entry.url)).size).toBe(1);
        expect(validators(run.seen), method).toEqual([
          undefined,
          undefined,
          undefined,
          undefined,
          tag,
        ]);
        unpaired(readValues(run)[3]);
      }

      // A write answered 303: the GET hop is never stored.
      const post = GitHub.route("POST /repos/{owner}/{repo}/issues", {
        payload: Schema.Struct({ title: Schema.String }),
      });
      const write = GitHub.call(post, { params, payload: { title: draw.marker } });
      const zenUrl = "https://api.github.com/zen";
      const writeRedirect = yield* remembering(
        Effect.all([readZen(), write, readZen()]),
        scriptedReplies(
          saved("warm", tag),
          reply(null, 303, { location: zenUrl }),
          saved("from write", '"write"'),
          unchanged(),
        ),
      );

      expect(writeRedirect.seen.map((each) => each.method)).toEqual(["GET", "POST", "GET", "GET"]);
      expect(validators(writeRedirect.seen)).toEqual([undefined, undefined, undefined, tag]);
      expect(readValues(writeRedirect)).toEqual(["warm", undefined, "warm"]);

      // A warmed GET that is redirected: same origin to another path, away and back, and back to its own path.
      const repo = GitHub.route(GetRepo.route, { body: "text", success: Schema.String });
      const destination = `https://api.github.com/repos/${encodeURIComponent(draw.marker)}/r`;
      const away = "https://elsewhere.test/hop";
      const other = GitHub.call(repo, { params });

      for (const [name, hops, to] of [
        ["301 to another path", [reply(null, 301, { location: destination })], destination],
        [
          "302 away and 307 back",
          [reply(null, 302, { location: away }), reply(null, 307, { location: destination })],
          destination,
        ],
        ["307 to its own path", [reply(null, 307, { location: zenUrl })], zenUrl],
      ] as const) {
        for (const final304 of [false, true]) {
          const origin = readZen();
          const run = yield* remembering(
            Effect.all([other, origin, Effect.exit(origin), origin, other]),
            scriptedReplies(
              saved("destination", '"dest"'),
              saved("origin", tag),
              ...hops,
              final304 ? unchanged() : saved("redirected", '"redirect"'),
              unchanged(),
              unchanged(),
            ),
          );
          const label = `${name}, ${final304 ? "304" : "200"}`;
          const offOrigin = hops.length === 2;

          expect(
            run.seen.map((each) => each.url),
            label,
          ).toEqual([
            destination,
            zenUrl,
            zenUrl,
            ...(offOrigin ? [away] : []),
            to,
            zenUrl,
            destination,
          ]);
          expect(validators(run.seen), label).toEqual([
            undefined,
            undefined,
            tag,
            ...(offOrigin ? [undefined] : []),
            undefined,
            tag,
            '"dest"',
          ]);

          const [dest, src, redirected, srcAgain, destAgain] = readValues(run);

          expect([dest, src, srcAgain, destAgain], label).toEqual([
            "destination",
            "origin",
            "origin",
            "destination",
          ]);

          if (final304) {
            unpaired(redirected);
          } else {
            expect(redirected, label).toEqual(Exit.succeed("redirected"));
          }
        }
      }
    }),
  rememberedRuns,
);

const traceDraws = Arbitrary.all({
  path: word,
  query: word,
  token: word,
  payload: word,
  etag: word,
  link: word,
});

// R10. Plants: report 200 for a remembered answer (the status rows read 200); mark a fresh, written or unpaired answer (their
// rows hold the marker); mark only after a successful decode (the refused page has none); put the ETag in an attribute (the
// leak check finds it).
it.effect.prop(
  "R10 a remembered answer's span has status 304 and kalfa.github.remembered_answer, no other span has the marker, and no span or log holds the tag, URL, query, token or body",
  { draw: traceDraws },
  ({ draw }) =>
    Effect.gen(function* () {
      const marker = (name: keyof typeof draw) => `private-${name}-${opaqueOf(draw[name])}`;
      const read = GitHub.route(LooseQuery.route, {
        body: "text",
        success: Schema.String,
        query: untyped({ filter: Schema.Unknown }),
      });
      const input = {
        params: { owner: marker("path"), repo: "r", ref: "main" },
        query: untyped({ filter: marker("query") }),
      };
      const go = GitHub.call(read, input);
      const post = GitHub.route("POST /repos/{owner}/{repo}/issues", {
        payload: Schema.Struct({ title: Schema.String }),
      });
      const write = GitHub.call(post, {
        params: input.params,
        payload: { title: marker("payload") },
      });
      const tag = `"${marker("etag")}"`;
      const run = yield* remembering(
        Effect.all([go, go, write, Effect.exit(go)]),
        scriptedReplies(
          saved(marker("payload"), tag, {
            link: `<https://api.github.com/${marker("link")}>; rel="next"`,
          }),
          unchanged(),
          reply(null, 204, { etag: tag }),
          unchanged({ etag: '"different"' }),
        ),
        { login: marker("token") },
      );
      const base = ["http.request.method", STATUS, "kalfa.github.operation"];

      expect(
        callSpans(run).map((span) => [span.attributes.get(STATUS), span.attributes.get(MARKER)]),
      ).toEqual([
        [200, undefined],
        [304, true],
        [204, undefined],
        [304, undefined],
      ]);
      expect(callSpans(run).map((span) => [...span.attributes.keys()].sort())).toEqual(
        [base, [...base, MARKER], base, base].map((keys) => keys.toSorted()),
      );

      const [first, second, , refused] = readValues(run);

      expect([first, second]).toEqual([marker("payload"), marker("payload")]);
      unpaired(refused);

      // (f) Pages: each page's span is marked on its own.
      const branch = { name: marker("payload") };
      const traversal = Stream.runCollect(
        GitHub.pages(ListBranches, { params: input.params, query: { per_page: 1 } }),
      );
      const pages = yield* remembering(
        Effect.all([traversal, traversal]),
        scriptedReplies(
          saved(JSON.stringify([branch]), tag, {
            link: `<https://api.github.com/${marker("link")}>; rel="prev"`,
          }),
          unchanged(),
        ),
      );

      expect(readValues(pages)).toEqual([[[branch]], [[branch]]]);
      expect(validators(pages.seen)).toEqual([undefined, tag]);
      expect(
        callSpans(pages).map((span) => [span.attributes.get(STATUS), span.attributes.get(MARKER)]),
      ).toEqual([
        [200, undefined],
        [304, true],
      ]);

      // (d) A remembered answer the Schema refuses is still marked: the mark comes before the decode.
      const strictBranches = GitHub.route(ListBranches.route, {
        query: { per_page: Schema.Int },
        success: Schema.Array(
          Schema.Struct({
            name: Schema.String.check(Schema.makeFilter((name) => `refused ${name}`)),
          }),
        ),
      });
      const strict = Stream.runCollect(
        GitHub.pages(strictBranches, { params: input.params, query: { per_page: 1 } }),
      );
      const strictCall = GitHub.call(strictBranches, {
        params: input.params,
        query: { per_page: 1 },
      });
      const freshFailure = yield* remembering(strict, () => saved(JSON.stringify([branch])));
      const refusedPages = yield* remembering(
        Effect.all([traversal, Effect.exit(strictCall), Effect.exit(strict)]),
        scriptedReplies(saved(JSON.stringify([branch]), tag), unchanged(), unchanged()),
      );

      expect(validators(refusedPages.seen)).toEqual([undefined, tag, tag]);

      const [, refusedCall, refusedPage] = readValues(refusedPages);

      expect(reason(refusedPage)).toMatchObject({ _tag: "Undecodable", side: "answer" });
      expect(reason(refusedPage)).toEqual(reason(freshFailure.exit));
      expect(reason(refusedCall)).toEqual(reason(freshFailure.exit));
      expect(
        callSpans(refusedPages).map((span) => [
          span.attributes.get(STATUS),
          span.attributes.get(MARKER),
        ]),
      ).toEqual([
        [200, undefined],
        [304, true],
        [304, true],
      ]);

      // Span names, attributes and events, and every log line. A page span's end status is left out: it keeps its failure's
      // cause, which is ticket 3960, not this one.
      const sought = Object.keys(draw).map((name) => `private-${name}-`);

      expect(
        showsAny(
          [
            ...[...run.spans, ...pages.spans, ...refusedPages.spans].map(spanText),
            ...run.logs,
            ...pages.logs,
            ...refusedPages.logs,
            Inspectable.toStringUnknown(reason(refused)),
          ],
          sought,
        ),
        "span attributes and events, logs, and the unpaired reply's reason",
      ).toEqual([]);
    }),
  rememberedRuns,
);

// R6, Injected (ticket 1947, plan rule 2). Kept in its own commits, since the owner may still rule that `Login.Injected` reads
// are remembered too. Plant: remember under `Injected` as under any login (the no-token rows send a tag).
it.effect.prop(
  "R6 Injected: under Login.Injected a call with no token of its own remembers nothing, and a call with its own token is remembered",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const tag = `"${opaqueOf(draw.marker)}"`;
      const own = tokenOf(draw.marker);
      const injected = new GitHub.Login.Injected();

      for (const [name, read] of [
        ["a login route", readZen()],
        ["an auth: none route", GitHub.call(Zen, {})],
      ] as const) {
        const run = yield* remembering(
          Effect.all([read, Effect.exit(read)]),
          scriptedReplies(saved(`answer:${draw.marker}`, tag), unchanged()),
          { login: "", as: injected },
        );

        expect(validators(run.seen), name).toEqual([undefined, undefined]);
        expect(
          run.seen.map((each) => each.headers.authorization),
          name,
        ).toEqual([undefined, undefined]);
        unpaired(readValues(run)[1]);
      }

      const owned = yield* remembering(
        Effect.all([readZen(own), readZen(), readZen(own)]),
        scriptedReplies(saved("own", tag), saved("proxied", tag), unchanged()),
        { login: "", as: injected },
      );

      expect(validators(owned.seen)).toEqual([undefined, undefined, tag]);
      expect(readValues(owned)).toEqual(["own", "proxied", "own"]);
    }),
  rememberedRuns,
);
