// Regression laws for the reviewed conditional GET boundaries, using only synthetic responses.
import { assert, beforeEach, expect, it } from "@effect/vitest";
import { Context, Effect, Exit, Inspectable, Layer, Stream } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { failure, word } from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import {
  conditionalLogin,
  conditionalRuns,
  readValues,
  readZen,
  rewriteMiddleRequests,
  saved,
  scriptedReplies,
  unchanged,
  unpaired,
} from "./GitHubLive.conditional-get.test-support.ts";
import { reply } from "./GitHubLive.test-support.ts";
import { resetBounded, through, validators } from "./GitHubLive.wire.test-support.ts";
import { ListBranches } from "./Pages.test-support.ts";

beforeEach(resetBounded);

const suppliedClient = (wrap: (client: HttpClient.HttpClient) => HttpClient.HttpClient) =>
  Layer.effect(HttpClient.HttpClient, Effect.map(HttpClient.HttpClient, wrap)).pipe(
    Layer.provide(FetchHttpClient.layer),
  );

const rewriteMiddleSends = (
  rewrite: (request: HttpClientRequest.HttpClientRequest) => HttpClientRequest.HttpClientRequest,
) =>
  suppliedClient((client) => {
    let exchanges = 0;
    return HttpClient.makeWith(
      (outgoing) =>
        client.postprocess(
          Effect.map(outgoing, (request) => {
            const index = exchanges++;
            return index === 1 || index === 2 ? rewrite(request) : request;
          }),
        ),
      client.preprocess,
    );
  });

it.effect.prop(
  "C1 an opaque retry reads a fresh success and never sends a remembered validator",
  { marker: word },
  ({ marker }) =>
    Effect.gen(function* () {
      const tag = `"${encodeURIComponent(marker)}"`;
      const read = readZen();
      const run = yield* through(
        Effect.all([read, read, Effect.exit(read)]),
        {
          ...conditionalLogin,
          client: suppliedClient(HttpClient.retryTransient({ retryOn: "response-only", times: 1 })),
        },
        scriptedReplies(saved(marker, tag), reply("transient", 503), saved(`fresh-${marker}`, tag), unchanged()),
      );
      expect(validators(run.seen)).toEqual([undefined, undefined, undefined, undefined]);
      const [first, retried, refused] = readValues(run);
      expect([first, retried]).toEqual([marker, `fresh-${marker}`]);
      unpaired(refused);
    }),
  conditionalRuns,
);

it.effect.prop(
  "C2, C3 and C5 opaque late rewrites never send an old validator or reuse an answer",
  { marker: word },
  ({ marker }) =>
    Effect.gen(function* () {
      const tag = `"${encodeURIComponent(marker)}"`;
      const read = readZen();
      const bearer = `Bearer ghp_other_${encodeURIComponent(marker).replaceAll("%", "_")}`;
      for (const [header, value] of [
        ["authorization", bearer],
        ["accept", "application/vnd.github.raw+json"],
        ["range", "bytes=0-1"],
        ["if-none-match", undefined],
      ] as const) {
        const client = rewriteMiddleSends((outgoing) =>
          value === undefined
            ? HttpClientRequest.removeHeader(outgoing, header)
            : HttpClientRequest.setHeader(outgoing, header, value),
        );
        const run = yield* through(
          Effect.all([read, read, Effect.exit(read), Effect.exit(read)]),
          { ...conditionalLogin, client },
          scriptedReplies(saved(marker, tag), saved(`fresh-${marker}`, tag), unchanged(), unchanged()),
        );
        expect(
          run.seen.slice(1, 3).map((sent) => sent.headers[header]),
          header,
        ).toEqual([value, value]);
        expect(validators(run.seen), header).toEqual([undefined, undefined, undefined, undefined]);
        const [first, fresh, refused, unchangedRequestRefused] = readValues(run);
        expect([first, fresh], header).toEqual([marker, `fresh-${marker}`]);
        unpaired(refused);
        unpaired(unchangedRequestRefused);
      }
    }),
  conditionalRuns,
);

it.effect.prop(
  "C3 an opaque client does not keep an answer under a rewritten or original bearer",
  { marker: word },
  ({ marker }) =>
    Effect.gen(function* () {
      const tag = `"${encodeURIComponent(marker)}"`;
      const otherTag = `"other-${encodeURIComponent(marker)}"`;
      const bearer = `Bearer ghp_other_${encodeURIComponent(marker).replaceAll("%", "_")}`;
      const read = readZen();
      const client = rewriteMiddleSends(HttpClientRequest.setHeader("authorization", bearer));
      const run = yield* through(
        Effect.all([read, read, Effect.exit(read), Effect.exit(read)]),
        { ...conditionalLogin, client },
        scriptedReplies(
          saved(marker, tag),
          saved(`other-${marker}`, otherTag),
          unchanged({ etag: otherTag }),
          unchanged({ etag: tag }),
        ),
      );
      expect(run.seen.map((sent) => sent.headers.authorization)).toEqual([
        "Bearer ghp_mock",
        bearer,
        bearer,
        "Bearer ghp_mock",
      ]);
      expect(validators(run.seen)).toEqual([undefined, undefined, undefined, undefined]);
      const [first, fresh, otherRefused, originalRefused] = readValues(run);
      expect([first, fresh]).toEqual([marker, `other-${marker}`]);
      unpaired(otherRefused);
      unpaired(originalRefused);
    }),
  conditionalRuns,
);

it.effect.prop(
  "C2 and C4 opaque range GETs read partial and full replies without keeping either",
  { marker: word },
  ({ marker }) =>
    Effect.gen(function* () {
      const tag = `"${encodeURIComponent(marker)}"`;
      const range = "bytes=0-1";
      const read = readZen();
      const run = yield* through(
        Effect.all([read, read, read, Effect.exit(read)]),
        { ...conditionalLogin, client: rewriteMiddleRequests("range", range) },
        (seen, index) => {
          if (index === 0) return saved(marker, tag);
          if (seen.headers["if-none-match"] === tag) return unchanged();
          if (index === 1) return saved("pa", '"partial"', { "content-range": "bytes 0-1/7" }, 206);
          if (index === 2) return saved("full anyway", '"other"');
          return unchanged();
        },
      );
      expect(run.seen.map((sent) => sent.headers.range)).toEqual([undefined, range, range, undefined]);
      expect(validators(run.seen)).toEqual([undefined, undefined, undefined, undefined]);
      const [first, partial, full, refused] = readValues(run);
      expect([first, partial, full]).toEqual([marker, "pa", "full anyway"]);
      unpaired(refused);
    }),
  conditionalRuns,
);

it.effect.prop(
  "C1 and C5 stock Fetch revalidates only when its layer provenance is visible",
  { marker: word },
  ({ marker }) =>
    Effect.gen(function* () {
      const tag = `"${encodeURIComponent(marker)}"`;
      const read = readZen();
      const run = (startClientFirst: boolean, client?: Layer.Layer<HttpClient.HttpClient>) =>
        through(
          Effect.all([read, Effect.exit(read)]),
          { ...conditionalLogin, startClientFirst, ...(client === undefined ? {} : { client }) },
          scriptedReplies(saved(marker, tag), unchanged()),
        );
      for (const startClientFirst of [false, true]) {
        const stock = yield* run(startClientFirst);
        expect(validators(stock.seen)).toEqual([undefined, tag]);
        expect(readValues(stock)).toEqual([marker, Exit.succeed(marker)]);
      }
      const isolated = Layer.unwrap(
        Effect.map(Layer.build(FetchHttpClient.layer), (context) =>
          Layer.succeed(HttpClient.HttpClient, Context.get(context, HttpClient.HttpClient)),
        ),
      );
      const unproven = yield* run(false, isolated);
      expect(validators(unproven.seen)).toEqual([undefined, undefined]);
      const [first, refused] = readValues(unproven);
      expect(first).toBe(marker);
      unpaired(refused);
    }),
  conditionalRuns,
);

it.effect.prop(
  "C5 matched ineligible metadata retires the validator, but contradictory tags do not",
  { marker: word },
  ({ marker }) =>
    Effect.gen(function* () {
      const tag = `"${encodeURIComponent(marker)}"`;
      const read = readZen();
      for (const [headers, confirmed] of [
        [{ etag: '"different"', vary: "*" }, false],
        [{ vary: "Accept, X-Unknown" }, true],
        [{ "cache-control": "no-store" }, true],
      ] as const) {
        const run = yield* through(
          Effect.all([read, Effect.exit(read), Effect.exit(read)]),
          conditionalLogin,
          scriptedReplies(saved(marker, tag), unchanged(headers), unchanged()),
        );
        expect(validators(run.seen), JSON.stringify(headers)).toEqual([undefined, tag, confirmed ? undefined : tag]);
        const [, refused, next] = readValues(run);
        unpaired(refused);
        if (confirmed) unpaired(next);
        else expect(next).toEqual(Exit.succeed(marker));
      }
    }),
  conditionalRuns,
);

it.effect.prop(
  "C8 a consumer failure keeps the caller's error but not its content in the pages span",
  { marker: word },
  ({ marker }) =>
    Effect.gen(function* () {
      const tag = `"${encodeURIComponent(marker)}"`;
      const branch = { name: `private-payload-${marker}` };
      const stream = GitHub.pages(ListBranches, { params: { owner: "o", repo: "r" }, query: { per_page: 1 } });
      let consumerError: Error | undefined;
      const failed = Stream.runForEach(stream, ([first]) => {
        consumerError = new Error(first?.name);
        return Effect.fail(consumerError);
      });
      const run = yield* through(
        Effect.andThen(Stream.runDrain(stream), failed),
        conditionalLogin,
        scriptedReplies(saved(JSON.stringify([branch]), tag), unchanged()),
      );
      expect(validators(run.seen)).toEqual([undefined, tag]);
      expect(consumerError?.message).toBe(branch.name);
      expect(failure(run.exit)).toBe(consumerError);
      const span = run.spans.filter((span) => span.name === "github.pages").at(-1);
      expect(span?.status._tag).toBe("Ended");
      expect(
        Inspectable.toStringUnknown(span?.status),
        "consumer detail must not be kept in the pages span",
      ).not.toContain(branch.name);
      if (span?.status._tag === "Ended" && Exit.isFailure(span.status.exit)) {
        expect(span.status.exit.cause.reasons).toEqual([]);
      } else {
        assert.fail("the pages span must record a content-free failure");
      }
    }),
  conditionalRuns,
);
