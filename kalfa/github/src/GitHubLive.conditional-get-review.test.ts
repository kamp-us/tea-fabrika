// Regression laws for the reviewed conditional GET boundaries, using only synthetic responses.
import { assert, beforeEach, expect, it } from "@effect/vitest";
import { Effect, Exit, Inspectable, Layer, Stream } from "effect";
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

const rewriteSecondSend = (
  rewrite: (request: HttpClientRequest.HttpClientRequest) => HttpClientRequest.HttpClientRequest,
) =>
  suppliedClient((client) => {
    let exchanges = 0;
    return HttpClient.makeWith(
      (outgoing) =>
        client.postprocess(Effect.map(outgoing, (request) => (exchanges++ === 1 ? rewrite(request) : request))),
      client.preprocess,
    );
  });

it.effect.prop(
  "C1 a retried direct GET keeps its validator across sends",
  { marker: word },
  ({ marker }) =>
    Effect.gen(function* () {
      const tag = `"${encodeURIComponent(marker)}"`;
      const read = readZen();
      const run = yield* through(
        Effect.all([read, Effect.exit(read)]),
        {
          ...conditionalLogin,
          client: suppliedClient(HttpClient.retryTransient({ retryOn: "response-only", times: 1 })),
        },
        scriptedReplies(saved(marker, tag), reply("transient", 503), unchanged()),
      );
      expect(validators(run.seen)).toEqual([undefined, tag, tag]);
      expect(readValues(run)).toEqual([marker, Exit.succeed(marker)]);
    }),
  conditionalRuns,
);

it.effect.prop(
  "C3 and C5 a late header rewrite cannot confirm a different request",
  { marker: word },
  ({ marker }) =>
    Effect.gen(function* () {
      const tag = `"${encodeURIComponent(marker)}"`;
      const read = readZen();
      const bearer = `Bearer ghp_other_${encodeURIComponent(marker).replaceAll("%", "_")}`;
      for (const [header, value] of [
        ["if-none-match", undefined],
        ["authorization", bearer],
        ["accept", "application/vnd.github.raw+json"],
      ] as const) {
        const client = rewriteSecondSend((outgoing) =>
          value === undefined
            ? HttpClientRequest.removeHeader(outgoing, header)
            : HttpClientRequest.setHeader(outgoing, header, value),
        );
        const run = yield* through(
          Effect.all([read, Effect.exit(read), read]),
          { ...conditionalLogin, client },
          scriptedReplies(saved(marker, tag), unchanged(), unchanged()),
        );
        expect(run.seen[1]?.headers[header], header).toBe(value);
        expect(validators(run.seen), header).toEqual([undefined, value === undefined ? undefined : tag, tag]);
        const [first, refused, last] = readValues(run);
        expect([first, last], header).toEqual([marker, marker]);
        unpaired(refused);
      }
    }),
  conditionalRuns,
);

it.effect.prop(
  "C3 a fresh answer under a late bearer rewrite cannot replace the login's answer",
  { marker: word },
  ({ marker }) =>
    Effect.gen(function* () {
      const tag = `"${encodeURIComponent(marker)}"`;
      const otherTag = `"other-${encodeURIComponent(marker)}"`;
      const bearer = `Bearer ghp_other_${encodeURIComponent(marker).replaceAll("%", "_")}`;
      const read = readZen();
      const client = rewriteSecondSend(HttpClientRequest.setHeader("authorization", bearer));
      const run = yield* through(
        Effect.all([read, read, read]),
        { ...conditionalLogin, client },
        scriptedReplies(saved(marker, tag), saved(`other-${marker}`, otherTag), unchanged()),
      );
      expect(run.seen.map((sent) => sent.headers.authorization)).toEqual([
        "Bearer ghp_mock",
        bearer,
        "Bearer ghp_mock",
      ]);
      expect(validators(run.seen)).toEqual([undefined, tag, tag]);
      expect(readValues(run)).toEqual([marker, `other-${marker}`, marker]);
    }),
  conditionalRuns,
);

it.effect.prop(
  "C2 and C4 range GETs bypass a warm full answer and do not replace it",
  { marker: word },
  ({ marker }) =>
    Effect.gen(function* () {
      const tag = `"${encodeURIComponent(marker)}"`;
      const range = "bytes=0-1";
      const read = readZen();
      const run = yield* through(
        Effect.all([read, read, read, read]),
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
      expect(validators(run.seen)).toEqual([undefined, undefined, undefined, tag]);
      expect(readValues(run)).toEqual([marker, "pa", "full anyway", marker]);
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
