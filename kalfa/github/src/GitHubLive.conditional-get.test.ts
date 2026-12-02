// Conditional GET laws for the live GitHub Layer, through a scripted fetch with no network.
import { assert, beforeEach, expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Inspectable,
  Layer,
  Redacted,
  Schema,
  SchemaGetter,
  Stream,
} from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import {
  between,
  failure,
  GetRepo,
  LooseQuery,
  reachable,
  SEED,
  spanText,
  untyped,
  word,
  Zen,
  ZenAsLogin,
} from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { githubGroupSettings, REPO_ANSWER, reply, showsAny } from "./GitHubLive.test-support.ts";
import { resetBounded, type Run, type Script, through, validators } from "./GitHubLive.wire.test-support.ts";
import { app, drawn, keyAt, readJwt } from "./Login.test-support.ts";
import { ListBranches } from "./Pages.test-support.ts";
import type * as Settings from "./Settings.ts";

beforeEach(resetBounded);

const conditionalDraw = Arbitrary.all({
  marker: word,
  capacity: between(2, 6),
  pages: between(2, 4),
  size: between(1, 5),
});
const conditionalRuns = { arbitrary: { seed: SEED, runs: 30 } };
const saved = (text: string, etag?: string, headers: Record<string, string> = {}, status = 200) =>
  reply(text, status, { ...headers, ...(etag === undefined ? {} : { etag }) });
const unchanged = (headers: HeadersInit = {}) => reply(null, 304, headers);
const readZen = (token?: string) =>
  GitHub.call(ZenAsLogin, {}, token === undefined ? undefined : { token: Redacted.make(token) });
const conditionalLogin = { login: "ghp_mock" };

const rewriteMiddleRequests = (name: string, value: string) => {
  let exchanges = 0;
  return Layer.effect(
    HttpClient.HttpClient,
    Effect.map(
      HttpClient.HttpClient,
      HttpClient.mapRequest((request) => {
        const exchange = exchanges++;
        return exchange === 1 || exchange === 2 ? HttpClientRequest.setHeader(request, name, value) : request;
      }),
    ),
  ).pipe(Layer.provide(FetchHttpClient.layer));
};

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

const scriptedReplies =
  (...answers: ReadonlyArray<Response | "fails">): Script =>
  (_seen, index) => {
    const answer = answers[index];
    if (answer === undefined || answer === "fails") throw new Error("the stand-in did not answer");
    return answer;
  };

const readValues = <A, E>(run: Run<A, E>): A => {
  assert.isTrue(Exit.isSuccess(run.exit), Exit.isFailure(run.exit) ? Cause.pretty(run.exit.cause) : undefined);
  if (Exit.isSuccess(run.exit)) return run.exit.value;
  throw new Error("expected the program to return its reads");
};

const reason = (exit: Exit.Exit<unknown, GitHub.GitHubError | GitHub.RateLimited>) => {
  const error = failure(exit);
  return error?._tag === "GitHubError" ? error.reason : error;
};

const unpaired = (exit: Exit.Exit<unknown, GitHub.GitHubError | GitHub.RateLimited>) => {
  expect(failure(exit)?._tag).toBe("GitHubError");
  expect(reason(exit)).toMatchObject({
    _tag: "Undecodable",
    side: "answer",
    message: "GitHub answered 304, which this client does not read",
  });
};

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
  "C1 repeat GETs send exactly the usable last validator",
  { draw: conditionalDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      const text = `answer:${draw.marker}`;
      const tag = `"${encodeURIComponent(draw.marker)}"`;
      const read = readZen();
      for (const etag of [tag, `W/${tag}`, '""', `"left,${encodeURIComponent(draw.marker)}"`]) {
        const run = yield* through(
          Effect.all([read, read, read, read, read, Effect.exit(read)]),
          conditionalLogin,
          scriptedReplies(
            saved(text, etag),
            unchanged(),
            saved("new", tag),
            unchanged(),
            saved("tagless"),
            unchanged(),
          ),
        );
        expect(validators(run.seen)).toEqual([undefined, etag, etag, tag, tag, undefined]);
        const [first, confirmed, newer, confirmedNewer, tagless, refused] = readValues(run);
        expect([first, confirmed, newer, confirmedNewer, tagless]).toEqual([text, text, "new", "new", "tagless"]);
        unpaired(refused);
      }
      for (const first of [
        saved(text),
        saved(text, "*"),
        saved(text, `${tag}, "other"`),
        saved(text, "unquoted"),
        saved(text, '"with space"'),
        saved(text, '"bad"quote"'),
        saved(text, tag, {}, 206),
        saved(text, tag, { "cache-control": "private, NO-STORE" }),
        saved(text, tag, { vary: "*" }),
        saved(text, tag, { vary: "Accept, X-Unknown" }),
        saved(text, tag, {}, 404),
      ]) {
        const run = yield* through(
          Effect.all([Effect.exit(read), Effect.exit(read)]),
          conditionalLogin,
          scriptedReplies(first, unchanged()),
        );
        expect(validators(run.seen)).toEqual([undefined, undefined]);
        unpaired(readValues(run)[1]);
      }
      for (const [failed, tagOfFailure] of [
        [saved("{}", '"bad"', {}, 404), "ClientError"],
        [saved("{}", '"bad"', {}, 500), "ServerError"],
        ["fails", "Unavailable"],
        [saved("{}", '"bad"', { "retry-after": "2" }, 429), "RateLimited"],
        [
          reply(new ReadableStream({ start: (controller) => controller.error(new Error("incomplete reply")) }), 200, {
            etag: '"bad"',
          }),
          "Unavailable",
        ],
      ] as const) {
        const run = yield* through(
          Effect.all([read, Effect.exit(read), read]),
          conditionalLogin,
          scriptedReplies(
            saved(text, tag, {
              "cache-control": 'private="name, no-store, other"',
              vary: " Accept, ACCEPT-ENCODING, Authorization, User-Agent, X-GitHub-Api-Version ",
            }),
            failed,
            unchanged(),
          ),
        );
        expect(validators(run.seen)).toEqual([undefined, tag, tag]);
        const [first, refused, last] = readValues(run);
        expect([first, last]).toEqual([text, text]);
        expect(reason(refused)?._tag).toBe(tagOfFailure);
      }
    }),
  conditionalRuns,
);

it.effect.prop(
  "C2 the emitted target and effective headers select the representation",
  { draw: conditionalDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      const tag = '"same"';
      const params = { owner: draw.marker, repo: "r", ref: "main" };
      const value = `${draw.marker} +&=%/#?`;
      const alternate = GitHub.route(LooseQuery.route, {
        body: "text",
        success: Schema.String,
        query: untyped({ filter: Schema.optionalKey(Schema.Unknown), other: Schema.optionalKey(Schema.Unknown) }),
        accept: "application/vnd.github.raw+json",
      });
      const defaulted = GitHub.route(LooseQuery.route, {
        body: "text",
        success: Schema.String,
        query: untyped({ filter: Schema.optionalKey(Schema.Unknown), other: Schema.optionalKey(Schema.Unknown) }),
        accept: "application/vnd.github+json",
      });
      const read = GitHub.route(LooseQuery.route, {
        body: "text",
        success: Schema.String,
        query: untyped({ filter: Schema.optionalKey(Schema.Unknown), other: Schema.optionalKey(Schema.Unknown) }),
      });
      const reversed = GitHub.route(LooseQuery.route, {
        body: "text",
        success: Schema.String,
        query: untyped({ other: Schema.optionalKey(Schema.Unknown), filter: Schema.optionalKey(Schema.Unknown) }),
      });
      const call = (query: unknown, op = read, p = params) => GitHub.call(op, { params: p, query: untyped(query) });
      for (const [name, first, second, equal] of [
        ["path", call({ filter: value }), call({ filter: value }, read, { ...params, ref: "other" }), false],
        ["encoded value", call({ filter: value }), call({ filter: `${value}+` }), false],
        ["scalar/list", call({ filter: value }), call({ filter: [value] }), false],
        ["list order", call({ filter: [value, "other"] }), call({ filter: ["other", value] }), false],
        [
          "query order",
          call({ filter: value, other: "other" }),
          call({ other: "other", filter: value }, reversed),
          false,
        ],
        ["media type", call({ filter: value }), call({ filter: value }, alternate), false],
        ["default media type", call({ filter: value }), call({ filter: value }, defaulted), true],
        ["empty list", call({}), call({ filter: [] }), true],
      ] as const) {
        const run = yield* through(
          Effect.all([first, second, first]),
          conditionalLogin,
          scriptedReplies(saved("one", tag), equal ? unchanged() : saved("two", tag), unchanged()),
        );
        expect(validators(run.seen), name).toEqual([undefined, equal ? tag : undefined, tag]);
        expect(readValues(run), name).toEqual(["one", equal ? "one" : "two", "one"]);
        expect(
          run.seen.map((each) => each.headers["x-github-api-version"]),
          name,
        ).toEqual(Array(3).fill("2022-11-28"));
        const parts = run.seen.map((each) => [each.url, each.headers.accept]);
        expect(JSON.stringify(parts[0]) === JSON.stringify(parts[1]), name).toBe(equal);
      }
      for (const apiUrl of ["https://api.github.com", "https://enterprise.test/api/v3", "https://api.github.com"]) {
        const run = yield* through(
          Effect.all([readZen(), readZen()]),
          { ...conditionalLogin, apiUrl },
          scriptedReplies(saved(apiUrl, tag), unchanged()),
        );
        expect(run.seen.map((each) => each.url)).toEqual([`${apiUrl}/zen`, `${apiUrl}/zen`]);
        expect(validators(run.seen)).toEqual([undefined, tag]);
        expect(readValues(run)).toEqual([apiUrl, apiUrl]);
      }
      for (const [field, usual, rewritten] of [
        ["user-agent", "kalfa-github", `stand-in-${encodeURIComponent(draw.marker)}`],
        ["host", undefined, "alternate.test"],
      ] as const) {
        const read = readZen();
        const varied = { vary: field };
        const run = yield* through(
          Effect.all([read, read, Effect.exit(read), read]),
          { ...conditionalLogin, client: rewriteMiddleRequests(field, rewritten) },
          scriptedReplies(saved("usual", tag, varied), saved("rewritten", tag, varied), unchanged(), unchanged()),
        );
        expect(
          run.seen.map((each) => each.headers[field]),
          field,
        ).toEqual([usual, rewritten, rewritten, usual]);
        expect(validators(run.seen), field).toEqual([undefined, undefined, undefined, tag]);
        const [first, second, refused, again] = readValues(run);
        expect([first, second, again], field).toEqual(["usual", "rewritten", "usual"]);
        unpaired(refused);
      }
    }),
  conditionalRuns,
);

it.effect.prop(
  "C3 each GET selects by its exact effective credential",
  { draw: conditionalDraw, login: drawn },
  ({ draw, login }) =>
    Effect.gen(function* () {
      const tag = '"same"';
      const first = `ghp_a${encodeURIComponent(draw.marker).replace(/[^A-Za-z0-9._~+/-]/gu, "_")}`;
      const second = `${first}b`;
      const anonymous = GitHub.call(Zen, {});
      const run = yield* through(
        Effect.all([
          readZen(),
          readZen(second),
          readZen(first),
          anonymous,
          readZen(second),
          anonymous,
          Effect.exit(readZen(`${first}\nx`)),
        ]),
        { login: first },
        scriptedReplies(
          saved("default", tag),
          saved("override", tag),
          unchanged(),
          saved("anonymous", tag),
          unchanged(),
          unchanged(),
        ),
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
      const [a, b, aAgain, c, bAgain, cAgain, refused] = readValues(run);
      expect([a, b, aAgain, c, bAgain, cAgain]).toEqual([
        "default",
        "override",
        "default",
        "anonymous",
        "override",
        "anonymous",
      ]);
      expect(reason(refused)).toMatchObject({ _tag: "Undecodable", side: "input" });
      const overrides = yield* through(
        Effect.all([readZen(first), readZen(second), readZen(first)]),
        conditionalLogin,
        scriptedReplies(saved("one", tag), saved("two", tag), unchanged()),
      );
      expect(validators(overrides.seen)).toEqual([undefined, undefined, tag]);
      expect(readValues(overrides)).toEqual(["one", "two", "one"]);
      for (const [read, usualBearer] of [
        [readZen(first), `Bearer ${first}`],
        [anonymous, undefined],
      ] as const) {
        const middlewareBearer = `Bearer ${second}`;
        const client = rewriteMiddleRequests("authorization", middlewareBearer);
        const run = yield* through(
          Effect.all([read, read, Effect.exit(read), read]),
          { ...conditionalLogin, client },
          scriptedReplies(saved("usual", tag), saved("middleware", tag), unchanged(), unchanged()),
        );
        expect(run.seen.map((each) => each.headers.authorization)).toEqual([
          usualBearer,
          middlewareBearer,
          middlewareBearer,
          usualBearer,
        ]);
        expect(validators(run.seen)).toEqual([undefined, undefined, undefined, tag]);
        const [usual, middleware, notPaired, again] = readValues(run);
        expect([usual, middleware, again]).toEqual(["usual", "middleware", "usual"]);
        unpaired(notPaired);
      }
      const pair = keyAt(login.key);
      const asApp = yield* through(
        Effect.all([readZen(), readZen(second), readZen()]),
        { login: "", as: app(login, pair.privatePem) },
        scriptedReplies(
          reply(JSON.stringify({ id: login.appId })),
          saved("app", tag),
          saved("override", tag),
          unchanged(),
        ),
      );
      const auth = asApp.seen.map((each) => each.headers.authorization);
      expect(readJwt(auth[1]?.slice(7) ?? "", pair.publicPem)?.verified).toBe(true);
      expect(auth.slice(2)).toEqual([`Bearer ${second}`, auth[1]]);
      expect(validators(asApp.seen)).toEqual([undefined, undefined, undefined, tag]);
      expect(readValues(asApp)).toEqual(["app", "override", "app"]);
    }),
  conditionalRuns,
);

it.effect.prop(
  "C4 validated wire replies go through the current reader and preserve page metadata",
  { draw: conditionalDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      const tag = '"read"';
      const input = { params: { owner: draw.marker, repo: "r" } };
      const body = JSON.stringify({ ...REPO_ANSWER, full_name: draw.marker });
      const id = GitHub.route(GetRepo.route, { success: Schema.Struct({ id: Schema.Int }) });
      const name = GitHub.route(GetRepo.route, { success: Schema.Struct({ full_name: Schema.String }) });
      const strict = GitHub.route(GetRepo.route, {
        success: Schema.Struct({ id: Schema.Int.check(Schema.isLessThan(0)) }),
      });
      const text = GitHub.route(GetRepo.route, { body: "text", success: Schema.String });
      let decodes = 0;
      const counted = GitHub.route(GetRepo.route, {
        body: "text",
        success: Schema.String.pipe(
          Schema.decodeTo(Schema.String, {
            decode: SchemaGetter.transformEffect((value: string) => Effect.sync(() => `${++decodes}:${value}`)),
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
      const fresh = yield* through(program, conditionalLogin, () => saved(body));
      decodes = 0;
      const confirmed = yield* through(program, conditionalLogin, (_seen, index) =>
        index === 0
          ? saved(body, tag)
          : Object.assign(unchanged(), {
              arrayBuffer: () => Promise.reject(new Error("the stand-in 304 body was read")),
            }),
      );
      expect(validators(confirmed.seen)).toEqual([undefined, tag, tag, tag, tag]);
      const results = (run: typeof fresh) => {
        const [one, two, three, four, refused] = readValues(run);
        return [one, two, three, four, reason(refused)];
      };
      expect(results(confirmed)).toEqual(results(fresh));
      expect(results(confirmed).slice(0, 4)).toEqual([
        { id: REPO_ANSWER.id },
        { full_name: draw.marker },
        body,
        `1:${body}`,
      ]);
      expect(results(confirmed)[4]).toMatchObject({ _tag: "Undecodable", side: "answer" });
      expect(decodes).toBe(1);
      const calls = confirmed.spans.filter((span) => span.name === "github.call");
      expect(calls.map((span) => span.attributes.get("kalfa.github.remembered_answer"))).toEqual([
        undefined,
        true,
        true,
        true,
        undefined,
      ]);

      const star = GitHub.route("GET /user/starred/{owner}/{repo}", { successStatus: 204 });
      const empty = yield* through(
        Effect.all([GitHub.call(star, input), GitHub.call(star, input)]),
        conditionalLogin,
        scriptedReplies(reply(null, 204, { etag: tag }), unchanged()),
      );
      expect(validators(empty.seen)).toEqual([undefined, tag]);
      expect(readValues(empty)).toEqual([undefined, undefined]);
      const status = GitHub.route(GetRepo.route, { body: "text", success: Schema.String, successStatus: 200 });
      const statuses = yield* through(
        Effect.all([
          GitHub.call(text, input),
          Effect.exit(GitHub.call(status, input)),
          Effect.exit(GitHub.call(status, input)),
        ]),
        conditionalLogin,
        scriptedReplies(saved(body, tag, {}, 201), unchanged(), saved(body, undefined, {}, 201)),
      );
      expect(validators(statuses.seen)).toEqual([undefined, tag, tag]);
      const [, replayedStatus, freshStatus] = readValues(statuses);
      expect(reason(replayedStatus)).toEqual(reason(freshStatus));
      expect(reason(replayedStatus)).toMatchObject({
        _tag: "Undecodable",
        side: "answer",
        message: "unexpected GitHub success status",
      });

      const { pages, size } = draw;
      const newTail = pages + 1;
      const link = (page: number) =>
        `<https://api.github.com/repositories/42/branches?per_page=${size}&page=${page}>; rel="next"`;
      const tags = (page: number, revision = 0) => `W/"${page}-${revision}"`;
      const pageText = (page: number, revision = 0) => `${draw.marker}:${page}:${revision}`;
      const answerPage = (page: number, revision = 0) =>
        saved(
          JSON.stringify([{ name: pageText(page, revision) }]),
          tags(page, revision),
          page >= pages ? {} : { link: link(page + 1) },
        );
      const traversal = Stream.runCollect(GitHub.pages(ListBranches, { ...input, query: { per_page: size } }));
      const sequence = Array.from({ length: pages }, (_, n) => n + 1);
      const pageRun = yield* through(
        Effect.all([traversal, traversal, traversal, traversal, traversal]),
        conditionalLogin,
        scriptedReplies(
          ...sequence.map((n) => answerPage(n)),
          ...sequence.map((n) => (n === 2 ? answerPage(n, 1) : unchanged())),
          ...sequence.map(() => unchanged()),
          unchanged({ link: link(newTail) }),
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
  conditionalRuns,
);

it.effect.prop(
  "C5 an unusable 304 fails once on the answer side",
  { draw: conditionalDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      const etag = `"${encodeURIComponent(draw.marker)}"`;
      const read = readZen();
      for (const [name, prefix, next, sent, answer] of [
        ["cold", [], read, undefined, unchanged()],
        ["other selection", [saved("other", etag)], readZen("ghp_other"), undefined, unchanged()],
        ["tagless replacement", [saved("old", etag), saved("new")], read, undefined, unchanged()],
        ["wrong tag", [saved("old", etag)], read, etag, unchanged({ etag: '"other"' })],
        ["malformed tag", [saved("old", etag)], read, etag, unchanged({ etag: `${etag}, "other"` })],
        ["strong is not identical", [saved("old", `W/${etag}`)], read, `W/${etag}`, unchanged({ etag })],
        ["changed Vary", [saved("old", etag)], read, etag, unchanged({ vary: "Accept, X-Unknown" })],
        ["no store", [saved("old", etag)], read, etag, unchanged({ "cache-control": "no-store" })],
      ] as const) {
        const run = yield* through(
          Effect.andThen(Effect.all(prefix.map(() => read)), Effect.exit(next)),
          conditionalLogin,
          scriptedReplies(...prefix, answer),
        );
        expect(run.seen, name).toHaveLength(prefix.length + 1);
        expect(validators(run.seen).at(-1), name).toBe(sent);
        unpaired(readValues(run));
        expect(
          run.spans
            .filter((span) => span.name === "github.call")
            .at(-1)
            ?.attributes.has("kalfa.github.remembered_answer"),
          name,
        ).toBe(false);
      }
      for (const changed of ["sent no validator", "evicted", "replaced"] as const) {
        const settings = yield* githubGroupSettings({ DEMO_GITHUB_REMEMBERED_ANSWERS: "1" });
        const waiting = yield* Deferred.make<void>();
        const complete = yield* Deferred.make<Response>();
        const wasWarm = changed !== "sent no validator";
        const replacing = changed === "evicted" ? readZen("ghp_other") : read;
        const program = Effect.gen(function* () {
          if (wasWarm) yield* read;
          const pending = yield* Effect.forkChild(Effect.exit(read));
          yield* Deferred.await(waiting);
          yield* replacing;
          yield* Deferred.succeed(complete, unchanged({ etag }));
          return yield* Fiber.join(pending);
        });
        const run = yield* through(program, { ...conditionalLogin, settings }, (_seen, index) => {
          if (index === (wasWarm ? 1 : 0)) {
            return Effect.runPromise(
              Deferred.succeed(waiting, undefined).pipe(Effect.andThen(Deferred.await(complete))),
            );
          }
          return saved(index === 0 ? "old" : "new", etag);
        });
        expect(validators(run.seen), changed).toEqual(
          wasWarm ? [undefined, etag, changed === "evicted" ? undefined : etag] : [undefined, undefined],
        );
        unpaired(readValues(run));
      }
      const confirms = yield* through(
        Effect.all([read, read, read]),
        conditionalLogin,
        scriptedReplies(saved("original", etag), unchanged({ etag: `W/${etag}` }), unchanged()),
      );
      expect(validators(confirms.seen)).toEqual([undefined, etag, `W/${etag}`]);
      expect(readValues(confirms)).toEqual(["original", "original", "original"]);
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

const checkCapacity = (capacity: number, settings: Settings.Values, prefix: string, replace: boolean) =>
  Effect.gen(function* () {
    const get = (index: number) => readZen(`ghp_${prefix}${index}`);
    const tag = (index: number) => `"tag-${index}"`;
    const warm = Array.from({ length: Math.max(capacity, 1) }, (_, index) => get(index));
    const evicted = replace ? 1 : 0;
    const survivor = replace ? 0 : 1;
    const run = yield* through(
      Effect.all([...warm, get(0), get(warm.length), Effect.exit(get(evicted)), Effect.exit(get(survivor))]),
      { ...conditionalLogin, settings },
      (_seen, index) => {
        if (index < warm.length) return saved(`answer-${index}`, tag(index));
        if (index === warm.length) return replace || capacity === 0 ? saved("replacement", tag(0)) : unchanged();
        if (index === warm.length + 1) return saved("extra", tag(warm.length));
        return unchanged();
      },
    );
    expect(validators(run.seen)).toEqual([
      ...warm.map(() => undefined),
      capacity === 0 ? undefined : tag(0),
      undefined,
      undefined,
      capacity === 0 ? undefined : tag(survivor),
    ]);
    const values = readValues(run);
    const missing = values.at(-2);
    const last = values.at(-1);
    if (!Exit.isExit(missing) || !Exit.isExit(last)) throw new Error("expected the two probes");
    unpaired(untyped(missing));
    if (capacity === 0) unpaired(untyped(last));
    else expect(last).toEqual(Exit.succeed(replace ? "replacement" : capacity === 1 ? "extra" : "answer-1"));
  });

it.effect.prop(
  "C6 one global insertion-ordered bound counts stored answers, not reads",
  { draw: conditionalDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      const prefix = encodeURIComponent(draw.marker).replace(/[^A-Za-z0-9]/gu, "_");
      for (const capacity of [0, 1, draw.capacity]) {
        const settings = yield* githubGroupSettings({ DEMO_GITHUB_REMEMBERED_ANSWERS: String(capacity) });
        yield* checkCapacity(capacity, settings, prefix, false);
        if (capacity > 1) yield* checkCapacity(capacity, settings, prefix, true);
      }
    }),
  conditionalRuns,
);

it.effect("C6 scenario: the real settings group supplies the stock bound of 500", () =>
  Effect.gen(function* () {
    const settings = yield* githubGroupSettings();
    yield* checkCapacity(500, settings, "default", false);
  }),
);

it.effect.prop(
  "C7 writes and redirected replies stay outside conditional GET",
  { draw: conditionalDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      const tag = '"warm"';
      const params = { owner: draw.marker, repo: "r", issue_number: 42, comment_id: 42 };
      const writes = [
        [
          GitHub.route("GET /repos/{owner}/{repo}/issues"),
          GitHub.call(
            GitHub.route("POST /repos/{owner}/{repo}/issues", { payload: Schema.Struct({ title: Schema.String }) }),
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
          GitHub.call(GitHub.route("PATCH /repos/{owner}/{repo}/issues/{issue_number}"), { params }),
          "PATCH",
        ],
        [
          GitHub.route("GET /repos/{owner}/{repo}/issues/comments/{comment_id}"),
          GitHub.call(GitHub.route("DELETE /repos/{owner}/{repo}/issues/comments/{comment_id}"), { params }),
          "DELETE",
        ],
      ] as const;
      for (const [get, write, method] of writes) {
        const read = GitHub.call(get, { params });
        const run = yield* through(
          Effect.all([read, write, write, Effect.exit(write), read]),
          conditionalLogin,
          scriptedReplies(
            reply(null, 204, { etag: tag }),
            reply(null, 204, { etag: '"write"' }),
            reply(null, 204, { etag: '"write"' }),
            unchanged(),
            unchanged(),
          ),
        );
        expect(run.seen.map((entry) => entry.method)).toEqual(["GET", method, method, method, "GET"]);
        expect(new Set(run.seen.map((entry) => entry.url)).size).toBe(1);
        expect(validators(run.seen)).toEqual([undefined, undefined, undefined, undefined, tag]);
        unpaired(readValues(run)[3]);
      }
      const post = GitHub.route("POST /repos/{owner}/{repo}/issues", {
        payload: Schema.Struct({ title: Schema.String }),
      });
      const write = GitHub.call(post, { params, payload: { title: draw.marker } });
      const zenUrl = "https://api.github.com/zen";
      const writeRedirect = yield* through(
        Effect.all([readZen(), write, readZen()]),
        conditionalLogin,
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

      const repo = GitHub.route(GetRepo.route, { body: "text", success: Schema.String });
      const destination = `https://api.github.com/repos/${encodeURIComponent(draw.marker)}/r`;
      const away = "https://elsewhere.test/hop";
      const other = GitHub.call(repo, { params });
      for (const offOrigin of [false, true]) {
        for (const final304 of [false, true]) {
          const hops = offOrigin
            ? [reply(null, 307, { location: away }), reply(null, 307, { location: destination })]
            : [reply(null, 307, { location: destination })];
          const origin = readZen();
          const run = yield* through(
            Effect.all([other, origin, Effect.exit(origin), origin, other]),
            conditionalLogin,
            scriptedReplies(
              saved("destination", '"dest"'),
              saved("origin", tag),
              ...hops,
              final304 ? unchanged() : saved("redirected", '"redirect"'),
              unchanged(),
              unchanged(),
            ),
          );
          expect(run.seen.map((each) => each.url)).toEqual([
            destination,
            zenUrl,
            zenUrl,
            ...(offOrigin ? [away] : []),
            destination,
            zenUrl,
            destination,
          ]);
          expect(run.seen.every((each) => each.method === "GET")).toBe(true);
          expect(validators(run.seen)).toEqual([
            undefined,
            undefined,
            tag,
            ...(offOrigin ? [undefined] : []),
            undefined,
            tag,
            '"dest"',
          ]);
          expect(run.seen.slice(3, -2).map((each) => each.headers.authorization)).toEqual(
            offOrigin ? [undefined, undefined] : ["Bearer ghp_mock"],
          );
          const [dest, src, redirected, srcAgain, destAgain] = readValues(run);
          expect([dest, src, srcAgain, destAgain]).toEqual(["destination", "origin", "origin", "destination"]);
          if (final304) unpaired(redirected);
          else expect(redirected).toEqual(Exit.succeed("redirected"));
        }
      }
      const direct = yield* through(
        Effect.all([readZen(), readZen()]),
        conditionalLogin,
        scriptedReplies(saved("original", tag), unchanged({ location: away })),
      );
      expect(validators(direct.seen)).toEqual([undefined, tag]);
      expect(readValues(direct)).toEqual(["original", "original"]);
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

const traceDraw = Arbitrary.all({ path: word, query: word, token: word, payload: word, etag: word, link: word });

it.effect.prop(
  "C8 confirmed reads trace the actual status and only a successful hit marker",
  { draw: traceDraw },
  ({ draw }) =>
    Effect.gen(function* () {
      const marker = (name: keyof typeof draw) => `private-${name}-${encodeURIComponent(draw[name])}`;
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
      const write = GitHub.call(post, { params: input.params, payload: { title: marker("payload") } });
      const tag = `"${marker("etag")}"`;
      const run = yield* through(
        Effect.all([go, go, write, Effect.exit(go)]),
        { login: marker("token").replace(/[^A-Za-z0-9._~+/-]/gu, "_") },
        scriptedReplies(
          saved(marker("payload"), tag, { link: `<https://api.github.com/${marker("link")}>; rel="next"` }),
          unchanged(),
          reply(null, 204, { etag: tag }),
          unchanged({ etag: '"different"' }),
        ),
      );
      const status = "http.response.status_code";
      const hit = "kalfa.github.remembered_answer";
      const base = ["http.request.method", status, "kalfa.github.operation"];
      const spans = run.spans.filter((span) => span.name === "github.call");
      expect(spans.map((span) => [span.attributes.get(status), span.attributes.get(hit)])).toEqual([
        [200, undefined],
        [304, true],
        [204, undefined],
        [304, undefined],
      ]);
      expect(spans.map((span) => [...span.attributes.keys()].sort())).toEqual(
        [base, [...base, hit], base, base].map((keys) => keys.toSorted()),
      );
      const [first, second, , refused] = readValues(run);
      expect([first, second]).toEqual([marker("payload"), marker("payload")]);
      unpaired(refused);
      const branch = { name: marker("payload") };
      const traversal = Stream.runCollect(GitHub.pages(ListBranches, { params: input.params, query: { per_page: 1 } }));
      const pages = yield* through(
        Effect.all([traversal, traversal]),
        conditionalLogin,
        scriptedReplies(
          saved(JSON.stringify([branch]), tag, { link: `<https://api.github.com/${marker("link")}>; rel="prev"` }),
          unchanged(),
        ),
      );
      expect(readValues(pages)).toEqual([[[branch]], [[branch]]]);
      expect(validators(pages.seen)).toEqual([undefined, tag]);
      expect(
        pages.spans
          .filter((span) => span.name === "github.call")
          .map((span) => [span.attributes.get(status), span.attributes.get(hit)]),
      ).toEqual([
        [200, undefined],
        [304, true],
      ]);
      const strictBranches = GitHub.route(ListBranches.route, {
        query: { per_page: Schema.Int },
        success: Schema.Array(
          Schema.Struct({ name: Schema.String.check(Schema.makeFilter((name) => `refused ${name}`)) }),
        ),
      });
      const strict = Stream.runCollect(GitHub.pages(strictBranches, { params: input.params, query: { per_page: 1 } }));
      const freshFailure = yield* through(strict, conditionalLogin, () => saved(JSON.stringify([branch])));
      const refusedPages = yield* through(
        Effect.andThen(traversal, strict),
        conditionalLogin,
        scriptedReplies(saved(JSON.stringify([branch]), tag), unchanged()),
      );
      expect(validators(refusedPages.seen)).toEqual([undefined, tag]);
      const refusal = reason(refusedPages.exit);
      expect(refusal).toMatchObject({ _tag: "Undecodable", side: "answer" });
      expect(refusal).toEqual(reason(freshFailure.exit));
      expect(showsAny(reachable(refusal ?? {}), [marker("payload")])).toEqual([marker("payload")]);
      const failedSpans = refusedPages.spans.slice(-2);
      expect(failedSpans.map((span) => span.name)).toEqual(["github.pages", "github.call"]);
      expect(
        failedSpans.map((span) =>
          span.status._tag === "Ended" && Exit.isFailure(span.status.exit) ? span.status.exit.cause.reasons : undefined,
        ),
        "failed page spans keep failure status, not the caller's cause",
      ).toEqual([[], []]);
      expect(failedSpans[1]?.attributes.get(status)).toBe(304);
      expect(failedSpans[1]?.attributes.has(hit)).toBe(false);

      const sought = Object.keys(draw).map((name) => `private-${name}-`);
      expect(
        showsAny(
          [
            ...[...run.spans, ...pages.spans, ...refusedPages.spans].flatMap((span) => [
              spanText(span),
              Inspectable.toStringUnknown(span.status),
            ]),
            ...run.logs,
            ...pages.logs,
            ...refusedPages.logs,
            Inspectable.toStringUnknown(reason(refused)),
          ],
          sought,
        ),
        "span attributes, events and completion, logs, and the unmatched reply reason",
      ).toEqual([]);
    }),
  conditionalRuns,
);
