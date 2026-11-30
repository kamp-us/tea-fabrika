// What the laws of `GitHubTest.httpClient` share (N1 to N8, ticket 2889): the routes, the live Layer over the stand-in, the
// classes the plan names (s, q, b, r, o, p, a, j, k) and the generators. Each law applies, to each value it draws, one made from
// it for every class, so every class is reached in every run. The JWTs a law aims at a check are made here with `node:crypto`,
// from a good one the real auth-app signed; the product never imports Node.
import { createHmac, createSign } from "node:crypto";
import {
  Arbitrary,
  Cause,
  Effect,
  Exit,
  Layer,
  Logger,
  Predicate,
  Redacted,
  References,
  Result,
  Schema,
  Stream,
  Tracer,
} from "effect";
import {
  between,
  CancelRun,
  Dispatch,
  failure,
  ListCheckRuns,
  Readme,
  spanText,
  textVariants,
  untyped,
  word,
  Zen,
} from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { liveSettings } from "./GitHubLive.test-support.ts";
import * as GitHubLive from "./GitHubLive.ts";
import { APP_ROUTE, keyAt, TOKEN_ROUTE, tokenOk } from "./Login.test-support.ts";
import * as Login from "./Login.ts";
import { ADVISORIES, DELETE_COMMENT, GET_BRANCH, INSTALLATION_TOKEN } from "./Octokit.test-support.ts";
import { fakeList, type Runs, runsInput } from "./Pages.test-support.ts";
import { CreatedIssue } from "./TestGitHub.test-support.ts";
import * as GitHubTest from "./TestGitHub.ts";

// ---- the routes

/** (s) A branch: its name is a path value that may hold any good text. */
const GetBranch = GitHub.route(GET_BRANCH, { success: Schema.Struct({ name: Schema.String }) });

/** (q) A read whose query keys take any value, so each kind of query value reaches the wire as it is. */
const LooseQuery = GitHub.route(ADVISORIES, {
  query: untyped({
    text: Schema.optionalKey(Schema.Unknown),
    count: Schema.optionalKey(Schema.Unknown),
    flag: Schema.optionalKey(Schema.Unknown),
    one: Schema.optionalKey(Schema.Unknown),
    many: Schema.optionalKey(Schema.Unknown),
    none: Schema.optionalKey(Schema.Unknown),
  }),
});

/** (b) A token ask whose payload is all optional, so `{}` is a whole body. */
const AskToken = GitHub.route(INSTALLATION_TOKEN, {
  payload: Schema.Struct({ repositories: Schema.optionalKey(Schema.Array(Schema.String)) }),
  success: Schema.Struct({ token: Schema.String }),
});

/** (r3) A 204 with no body at all. */
const DeleteComment = GitHub.route(DELETE_COMMENT);

/** (r5) A plain read, refused. */
export const GetRepo = GitHub.route("GET /repos/{owner}/{repo}", { success: Schema.Struct({ id: Schema.Int }) });

/** (o1) Two routes whose templates both match `/user/repos`. */
export const UserRepos = GitHub.route("GET /user/repos");

export const UserById = GitHub.route("GET /user/{account_id}");

/** (o2) Two routes whose templates both match `/compare/a...b`. */
export const CompareSplit = GitHub.route("GET /repos/{owner}/{repo}/compare/{base}...{head}");

/** N4: a path one segment past the repository's, and one segment short of a pull's files. */
export const ListPulls = GitHub.route("GET /repos/{owner}/{repo}/pulls");

export const PullFiles = GitHub.route("GET /repos/{owner}/{repo}/pulls/{pull_number}/files");

export const CompareJoined = GitHub.route("GET /repos/{owner}/{repo}/compare/{basehead}");

// ---- the live Layer over the stand-in

/** The live `GitHub` Layer for a login, over the stand-in, at `apiUrl` (the default when not given). */
export const liveOver = (client: GitHubTest.Client, login: Login.Login, apiUrl?: string) =>
  GitHubLive.layer({ login, settings: liveSettings(apiUrl === undefined ? {} : { apiUrl }) }).pipe(
    Layer.provide(client.layer),
  );

/** A plain token login. */
export const tokenLogin = (token: string) => new Login.Token({ token: Redacted.make(token) });

/** The text a request went with, or `undefined` when it went with nobody. */
export const bearerOf = (request: GitHub.Request | undefined): string | undefined =>
  request?.auth._tag === "Token" ? Redacted.value(request.auth.token) : undefined;

/** A token's text from a drawn word: letters and digits only, so a header carries it, and never empty. */
export const tokenText = (prefix: string, drawn: string): string =>
  `${prefix}${drawn.replace(/[^A-Za-z0-9]/gu, "")}x${drawn.length}`;

/** An answer that counts its runs and keeps what it was handed: params, query and body, as the Request carried them. */
interface Recorder {
  readonly answer: GitHubTest.Answer;
  readonly asked: Array<Pick<GitHub.Request, "params" | "query" | "body" | "accept">>;
}

export const recorded = (answer: GitHubTest.Answer): Recorder => {
  const asked: Array<Pick<GitHub.Request, "params" | "query" | "body" | "accept">> = [];

  return {
    asked,
    answer: {
      route: answer.route,
      reply: (request) => {
        asked.push({
          params: request.params,
          query: request.query,
          ...(request.body === undefined ? {} : { body: request.body }),
          ...(request.accept === undefined ? {} : { accept: request.accept }),
        });

        return answer.reply(request);
      },
    },
  };
};

/** A hand-written answer that says which one replied: it records its own name, and replies 200 with no body to read. */
export const marked = (route: GitHub.RouteName, name: string, heard: Array<string>): GitHubTest.Answer => ({
  route,
  reply: () => {
    heard.push(name);

    return { status: 200, headers: { "content-type": "application/json; charset=utf-8" }, body: "{}" };
  },
});

/** A query with each value as its text, and an empty list left out: what a URL carries of it. */
export const asText = (query: GitHub.Request["query"]): Readonly<Record<string, string | ReadonlyArray<string>>> =>
  Object.fromEntries(
    Object.entries(query)
      .filter(([, value]) => !(Array.isArray(value) && value.length === 0))
      .map(([key, value]) => [key, Array.isArray(value) ? value.map(String) : String(value)] as const),
  );

/** How a run ended, as a law compares two: the value, the typed failure, or the die's text. */
export const outcome = <A, E>(exit: Exit.Exit<A, E>) =>
  Exit.isSuccess(exit)
    ? { value: exit.value }
    : Cause.hasDies(exit.cause)
      ? { died: Cause.pretty(exit.cause) }
      : { failed: failure(exit) };

/** The message a run died with, or `undefined` when it did not die. */
export const diedWith = <A, E>(exit: Exit.Exit<A, E>): string | undefined =>
  Exit.isFailure(exit) && Cause.hasDies(exit.cause)
    ? Result.match(Cause.findDefect(exit.cause), {
        onFailure: () => undefined,
        onSuccess: (defect) => (Predicate.isString(defect) ? defect : String(defect)),
      })
    : undefined;

// ---- (N1) the cases: one program per class, and the answer it runs on

/** One case of N1: the answer, and the program that reaches it through `call` or `pages`. */
interface Case {
  readonly name: string;
  readonly answer: GitHubTest.Answer;
  readonly program: Effect.Effect<unknown, GitHub.GitHubError | GitHub.RateLimited, GitHub.GitHub>;
}

/** What one run of N1 draws. */
export const sameDraws = Arbitrary.all({
  owner: word,
  repo: word,
  base: word,
  length: between(0, 100000),
  number: between(-1_000_000, 1_000_000),
  fraction: between(1, 999),
  flag: between(0, 1),
  items: Arbitrary.array(word, { minLength: 2, maxLength: 5 }),
  status: between(400, 499),
  said: word,
  pages: between(1, 3),
  perPage: between(1, 100),
  ids: Arbitrary.array(between(0, 2_000_000_000), { minLength: 3, maxLength: 9 }),
  issue: between(1, 1_000_000),
});

type SameDraw = typeof sameDraws extends Arbitrary.Arbitrary<infer A> ? A : never;

/** The pages of (r7): `pages` lists of the drawn ids, one to three of them. */
const pageList = (draw: SameDraw): ReadonlyArray<Runs> =>
  Array.from({ length: draw.pages }, (_, page) =>
    draw.ids.slice(page, page + 2).map((id) => ({
      id,
      name: `${draw.said}${page}`,
      status: "queued" as const,
      conclusion: null,
      head_sha: draw.said,
      app: { id, slug: draw.said, more: { deep: [id] } },
    })),
  );

/** Every case of N1 for a draw: each class the plan names for s, q, b and r. */
export const sameCases = (draw: SameDraw): ReadonlyArray<Case> => {
  const { owner, repo } = draw;
  const texts = textVariants(draw.base, draw.length).filter((each) => !each.refused);
  const number = draw.number + draw.fraction / 1000;
  const flag = draw.flag === 1;
  const [first = "a", ...rest] = draw.items;

  return [
    // (s) Every good text as a path value: each reaches the decode in `match`.
    ...texts.map((text): Case => ({
      name: `s: ${text.name}`,
      answer: GitHubTest.answer(GetBranch, (asked) => ({ name: asked.params["branch"] ?? "" })),
      program: GitHub.call(GetBranch, { params: { owner, repo, branch: text.value } }),
    })),
    // (q1) to (q4): a text, a number, a boolean; a one-item list; a list of two or more with numbers; an empty list.
    ...texts.map((text): Case => ({
      name: `q1: the text ${text.name}`,
      answer: GitHubTest.answer(LooseQuery, () => []),
      program: GitHub.call(LooseQuery, { query: { text: text.value, count: number, flag } }),
    })),
    {
      name: "q2: a one-item list",
      answer: GitHubTest.answer(LooseQuery, () => []),
      program: GitHub.call(LooseQuery, { query: { one: [first] } }),
    },
    {
      name: "q3: a list of two or more, numbers included",
      answer: GitHubTest.answer(LooseQuery, () => []),
      program: GitHub.call(LooseQuery, { query: { many: [first, draw.number, ...rest, number] } }),
    },
    {
      name: "q4: an empty list beside a text",
      answer: GitHubTest.answer(LooseQuery, () => []),
      program: GitHub.call(LooseQuery, { query: { none: [], text: first } }),
    },
    // (b) No payload; `{}` as the whole body; a nested object; each falsy value; a text past ASCII.
    {
      name: "b: no payload, r2: a 202",
      answer: GitHubTest.answer(CancelRun, () => ({}), { status: 202 }),
      program: GitHub.call(CancelRun, { params: { owner, repo, run_id: draw.issue } }),
    },
    {
      name: "b: {} as the whole body, r2: a 201",
      answer: GitHubTest.answer(AskToken, () => ({ token: draw.said }), { status: 201 }),
      program: GitHub.call(AskToken, { params: { installation_id: draw.issue }, payload: {} }),
    },
    ...[null, 0, false, "", [], {}, { deep: [first, { more: [null, draw.number] }] }, "éşİ设😀"].map(
      (value, index): Case => ({
        name: `b: the value ${JSON.stringify(value)}, r1: a 200`,
        answer: GitHubTest.answer(Dispatch, () => ({ workflow_run_id: index, run_url: draw.said })),
        program: GitHub.call(Dispatch, {
          params: { owner, repo, workflow_id: draw.said },
          payload: { ref: first, inputs: { value } },
        }),
      }),
    ),
    // (r2) A 201 whose payload is a text.
    {
      name: "r2: a 201",
      answer: GitHubTest.answer(CreatedIssue, (asked) => ({ number: draw.issue, title: asked.payload.title }), {
        status: 201,
      }),
      program: GitHub.call(CreatedIssue, { params: { owner, repo }, payload: { title: first } }),
    },
    // (r3) A bare 204, and a bodiless route's 204 beside its 200.
    {
      name: "r3: a bare 204",
      answer: GitHubTest.answer(DeleteComment, () => undefined, { status: 204 }),
      program: GitHub.call(DeleteComment, { params: { owner, repo, comment_id: draw.issue } }),
    },
    {
      name: "r3: a bodiless route's 204",
      answer: GitHubTest.answer(Dispatch, () => undefined, { status: 204 }),
      program: GitHub.call(Dispatch, { params: { owner, repo, workflow_id: draw.said }, payload: { ref: first } }),
    },
    // (r4) A text route whose media type the route declares: `accept` reaches the answer as GitHubTest.layer hands it. Every
    // other case declares none.
    {
      name: "r4: a route that declares accept",
      answer: GitHubTest.answer(Readme, () => `# ${draw.said}\n${first}`),
      program: GitHub.call(Readme, { params: { owner, repo } }),
    },
    // (r4) A text route, sent with nobody (a5).
    {
      name: "r4: a text route",
      answer: GitHubTest.answer(Zen, () => `${draw.said} ${first}\n`),
      program: GitHub.call(Zen, {}),
    },
    // (r5) A refusal with each mix of GitHub's error fields.
    ...[0, 1, 2, 3, 4, 5, 6, 7].map((mix): Case => ({
      name: `r5: a ${draw.status} with fields ${mix}`,
      answer: GitHubTest.refuse(GetRepo, {
        status: untyped(draw.status === 429 ? 422 : draw.status),
        ...((mix & 1) === 0 ? {} : { message: draw.said }),
        ...((mix & 2) === 0 ? {} : { documentation_url: `https://docs.github.com/${first}` }),
        ...((mix & 4) === 0 ? {} : { errors: [{ code: first }, draw.said] }),
      }),
      program: GitHub.call(GetRepo, { params: { owner, repo } }),
    })),
    // (r6) A 429: a rate limit, which fails at once with no waiting on either side.
    {
      name: "r6: a 429",
      answer: GitHubTest.refuse(GetRepo, { status: 429 }),
      program: GitHub.call(GetRepo, { params: { owner, repo } }),
    },
    // (r7) One to three pages, read with `pages`.
    {
      name: `r7: ${draw.pages} pages`,
      answer: fakeList(pageList(draw)),
      program: GitHub.pages(ListCheckRuns, runsInput({ owner, repo, ref: first, perPage: draw.perPage })).pipe(
        Stream.runCollect,
      ),
    },
  ];
};

// ---- (p) addresses

/** (p2) An address with a port and a path, as GitHub Enterprise Server's: a host made of the drawn word. */
export const enterprise = (drawn: string): { readonly origin: string; readonly apiUrl: string } => {
  const origin = `https://${tokenText("h", drawn).toLowerCase()}.example:8443`;

  return { origin, apiUrl: `${origin}/api/v3` };
};

/** (p3) and (p4): where an off-site redirect sends a request, for an address of (p2). */
export const outside = (origin: string): ReadonlyArray<{ readonly name: string; readonly url: string }> => [
  { name: "p3: another host", url: `https://elsewhere.example:8443/api/v3/repos/o/r` },
  { name: "p3: the same host, another port", url: `${origin.replace(":8443", ":9443")}/api/v3/repos/o/r` },
  { name: "p3: the same host, plain http", url: `${origin.replace("https:", "http:")}/api/v3/repos/o/r` },
  { name: "p3: the same host, no api path", url: `${origin}/repos/o/r` },
  { name: "p4: a path that starts with the api path's text", url: `${origin}/api/v30/repos/o/r` },
];

// ---- (j) JWTs

/** Text as base64url. */
const part = (value: unknown): string =>
  Buffer.from(Predicate.isString(value) ? value : JSON.stringify(value)).toString("base64url");

/** An RS256 JWT of a header and a claims part, signed with a PKCS#8 key. */
const signedWith = (privatePem: string, header: string, claims: string): string =>
  `${header}.${claims}.${createSign("RSA-SHA256").update(`${header}.${claims}`).sign(privatePem).toString("base64url")}`;

/** The claims of a JWT, read. */
const claimsOf = (jwt: string): Record<string, unknown> => {
  const parsed: unknown = JSON.parse(Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString("utf8"));

  return Predicate.isObject(parsed) ? { ...parsed } : {};
};

/**
 * (j1) to (j6), (j8) and (j9): bad JWTs made from a good one the real auth-app signed, each well formed up to the check it
 * aims at (j8 and j9 pass the signature, so only the header's `alg` refuses them), and (j7) the good one with its `iss` as text,
 * which must pass. `key` is the App's pool index.
 */
export const jwtClasses = (
  good: string,
  appId: number,
  key: number,
): ReadonlyArray<{ readonly name: string; readonly jwt: string; readonly passes: boolean }> => {
  const [header = "", claims = "", signature = ""] = good.split(".");
  const right = keyAt(key).privatePem;
  const other = keyAt(key + 1).privatePem;
  const flipped = Buffer.from(signature, "base64url");

  flipped[0] = (flipped[0] ?? 0) ^ 1;

  const hsHeader = part({ alg: "HS256", typ: "JWT" });

  return [
    { name: "j1: signed by another key of the pool", jwt: signedWith(other, header, claims), passes: false },
    {
      name: "j2: signed by the right key, another App id",
      jwt: signedWith(right, header, part({ ...claimsOf(good), iss: appId + 1 })),
      passes: false,
    },
    { name: 'j3: alg "none", no signature', jwt: `${part({ alg: "none", typ: "JWT" })}.${claims}.`, passes: false },
    {
      name: 'j4: alg "HS256", keyed with the public key',
      jwt: `${hsHeader}.${claims}.${createHmac("sha256", keyAt(key).publicPem).update(`${hsHeader}.${claims}`).digest("base64url")}`,
      passes: false,
    },
    {
      name: "j5: one signature byte flipped",
      jwt: `${header}.${claims}.${flipped.toString("base64url")}`,
      passes: false,
    },
    {
      name: "j6: a claims part that is not base64url JSON",
      jwt: signedWith(right, header, part(`not json ${appId}`)),
      passes: false,
    },
    {
      name: 'j8: signed with RS256 by the right key, its header says alg "none"',
      jwt: signedWith(right, part({ alg: "none", typ: "JWT" }), claims),
      passes: false,
    },
    {
      name: 'j9: signed with RS256 by the right key, its header says alg "HS256"',
      jwt: signedWith(right, hsHeader, claims),
      passes: false,
    },
    {
      name: "j7: the right key, iss as text",
      jwt: signedWith(right, header, part({ ...claimsOf(good), iss: String(appId) })),
      passes: true,
    },
  ];
};

/** The answers an App login and an installation login need: `GET /app`, and the token route's 201 with the fake's token. */
export const loginAnswers = (appId: number): ReadonlyArray<GitHubTest.Answer> => {
  let asks = 0;

  return [
    {
      route: APP_ROUTE,
      reply: () => ({
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8" },
        body: JSON.stringify({ id: appId }),
      }),
    },
    {
      route: TOKEN_ROUTE,
      reply: () => {
        asks += 1;

        return tokenOk(appId, asks);
      },
    },
  ];
};

/** What the JWT laws draw: the App and installation ids, a key of the pool, and words for tokens. */
export const appDraws = Arbitrary.all({
  appId: between(1, 10_000_000),
  installationId: between(1, 10_000_000),
  key: between(0, 2),
  owner: word,
  repo: word,
  token: word,
  marker: word,
});

// ---- what a run shows

/** What a run showed: how it ended, every span's text and every log line. */
interface Shown<A, E> {
  readonly exit: Exit.Exit<A, E>;
  readonly spans: ReadonlyArray<string>;
  readonly logs: ReadonlyArray<string>;
}

/** Runs `effect` under a recording tracer and a logger at every level, and reads back what it showed. */
export const shown = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<Shown<A, E>, never, R> =>
  Effect.gen(function* () {
    const spans: Array<Tracer.Span> = [];
    const logs: Array<string> = [];
    const delegate = yield* Tracer.Tracer;

    const tracer = Tracer.make({
      span(options) {
        const span = delegate.span(options);
        spans.push(span);

        return span;
      },
    });

    const logger = Logger.map(Logger.formatStructured, (entry) => {
      logs.push(JSON.stringify(entry));
    });

    const exit = yield* effect.pipe(
      Effect.withTracer(tracer),
      Effect.provide(Logger.layer([logger])),
      Effect.provideService(References.MinimumLogLevel, "All"),
      Effect.exit,
    );

    return { exit, spans: spans.map(spanText), logs };
  });

/** Every 16-character window of a secret text: a text that holds any of them shows part of it. */
export const windows = (secret: string): ReadonlyArray<string> =>
  secret.length <= 16
    ? [secret]
    : Array.from({ length: secret.length - 15 }, (_, start) => secret.slice(start, start + 16));
