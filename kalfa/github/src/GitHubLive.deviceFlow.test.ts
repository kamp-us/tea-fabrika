// The live Layer's device sender (ticket 1958): L1 to L3, and T1's live half, on `TestClock`. A small stand-in for the HTTP
// client under `GitHubLive.layer` answers each request from a script and keeps what it was sent, so every line the device sender
// adds runs with no socket and no network. Every token, code and host is a text made from a drawn marker.
import { describe, expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Cause,
  Clock,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Redacted,
  Schema,
  Stream,
  Tracer,
} from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import {
  badCodes,
  badTokens,
  CODE_ROUTE,
  codeAnswer,
  endsOf,
  expiryCases,
  type Failure,
  nearExpiry,
  options,
  pollReply,
  scripts,
  secretsOf,
  secretTexts,
  timesOf,
  TOKEN_ROUTE,
} from "./DeviceFlow.test-support.ts";
import {
  between,
  json,
  reachable,
  recordedRun,
  SEED,
  spanText,
  tokenForms,
  word,
} from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { goodAddresses, host, liveSettings, pick, showsAny } from "./GitHubLive.test-support.ts";
import * as GitHubLive from "./GitHubLive.ts";
import * as Login from "./Login.ts";
import * as Settings from "./Settings.ts";

/** What the stand-in was sent: the method, the whole URL, the headers and the body text. */
interface Seen {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** What the stand-in answers: a reply with a body to send as JSON or as it is, or no answer at all (the connection failed). */
type Answer =
  | {
      readonly status: number;
      readonly headers?: Readonly<Record<string, string>>;
      readonly body: unknown;
    }
  | {
      readonly status: number;
      readonly headers?: Readonly<Record<string, string>>;
      readonly text: string;
    }
  | "no answer";

const JSON_TYPE = { "content-type": "application/json; charset=utf-8" } as const;

/** A stand-in HTTP client that answers request k with `answer(k, seen)` and keeps each request, with the Clock's time then. */
const standIn = (answer: (index: number, seen: Seen) => Answer) => {
  const seen: Array<Seen> = [];
  const times: Array<number> = [];
  const layer = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url) =>
      Effect.gen(function* () {
        const body =
          request.body._tag === "Uint8Array"
            ? new TextDecoder().decode(request.body.body)
            : request.body._tag === "Empty"
              ? ""
              : yield* Effect.die(`a ${request.body._tag} body`);
        const one: Seen = { method: request.method, url: url.href, headers: request.headers, body };

        seen.push(one);
        times.push(yield* Clock.currentTimeMillis);

        const given = answer(seen.length - 1, one);

        if (given === "no answer") {
          return yield* new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({
              request,
              cause: new TypeError("fetch failed"),
            }),
          });
        }

        return HttpClientResponse.fromWeb(
          request,
          new Response(
            "text" in given
              ? given.text
              : given.body === undefined
                ? null
                : JSON.stringify(given.body),
            {
              status: given.status,
              headers: { ...JSON_TYPE, ...given.headers },
            },
          ),
        );
      }),
    ),
  );

  return { layer, seen: () => [...seen], times: () => [...times] };
};

/** The live settings with `github.web-url` set to `web` and `github.api-url` to `api`. */
const settingsFor = (web: string, api: string, longestWait = "0 seconds"): Settings.Values => ({
  ...liveSettings({ apiUrl: api, longestWait }),
  webUrl: Schema.decodeUnknownSync(Settings.WebUrl)(web),
});

/** (k) The logins a device request must never carry: a plain token holding `marker`, and no token at all. */
const loginsFor = (
  marker: string,
): ReadonlyArray<{ readonly name: string; readonly login: GitHub.Login.Login }> => [
  {
    name: "k: a plain token",
    login: new GitHub.Login.Token({ token: Redacted.make(`ghp_${marker}LOGIN`) }),
  },
  { name: "k: injected", login: new GitHub.Login.Injected() },
];

/** Runs `program` over the live Layer on the stand-in, on `TestClock`, to its end. */
const live = <A, E>(
  program: Effect.Effect<A, E, GitHub.GitHub>,
  login: GitHub.Login.Login,
  settings: Settings.Values,
  client: Layer.Layer<HttpClient.HttpClient>,
) =>
  Effect.gen(function* () {
    const fiber = yield* program.pipe(
      Effect.provide(
        GitHubLive.layer({ login, settings }).pipe(Layer.provide(client), Layer.orDie),
      ),
      Effect.exit,
      Effect.forkChild,
    );

    yield* TestClock.adjust(Duration.hours(1));

    return yield* Fiber.join(fiber);
  });

const flowItems = (given: { readonly clientId: string; readonly scope?: string }) =>
  Stream.runCollect(Login.deviceFlow(given));

/** The code answer for a secret set, with a 1 second interval. */
const codeBody = (secrets: ReturnType<typeof secretsOf>) => ({
  device_code: secrets.deviceCode,
  user_code: secrets.userCode,
  verification_uri: `https://${secrets.verificationHost}/login/device`,
  expires_in: 900,
  interval: 1,
});

const drawnLive = Arbitrary.all({
  address: Arbitrary.all({ host, port: between(1025, 60000) }),
  ip: Arbitrary.array(between(1, 255), { minLength: 4, maxLength: 4 }),
  marker: word,
  host,
  options,
  pending: between(0, 2),
});

const failureOf = (exit: Exit.Exit<unknown, unknown>): unknown =>
  Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined;

// L1. Plant: `prependUrl(apiUrl)` (every URL is on the API's host); route `sendDeviceFlow` through the login (the plain token's
// bearer shows); send `scope` as an empty text when none was given (the body has a key too many); send GitHub's API version.
describe("L1, what a device request carries", () => {
  it.effect.prop(
    "L1 property: the code and token requests reach the HTTP client as a POST to web-url and GitHub's path, a path prefix kept and one trailing slash dropped, asking for JSON, with exactly the body keys GitHub reads (scope only when given), and no Authorization header and no API version under every login",
    { drawn: drawnLive },
    ({ drawn }) =>
      Effect.gen(function* () {
        const secrets = secretsOf(drawn.marker, drawn.host);
        const addresses = [
          ...goodAddresses(drawn.address.host, drawn.address.port).filter(
            (each) => !each.value.includes("api.github.com"),
          ),
          { name: "e: an IPv4 host", value: `https://${drawn.ip.join(".")}` },
          { name: "e: an IPv4 host and a port", value: `https://${drawn.ip.join(".")}:8443/ghe` },
        ];

        for (const address of addresses) {
          for (const { name, login } of loginsFor(drawn.marker)) {
            const label = `${address.name}, ${name}`;
            const client = standIn((index) =>
              index === 0
                ? { status: 200, body: codeBody(secrets) }
                : index <= drawn.pending
                  ? { status: 200, body: { error: "authorization_pending" } }
                  : {
                      status: 200,
                      body: { access_token: secrets.accessToken, token_type: "bearer" },
                    },
            );
            const exit = yield* live(
              flowItems(drawn.options),
              login,
              settingsFor(address.value, "https://api.github.com"),
              client.layer,
            );
            const seen = client.seen();
            const base = address.value.replace(/\/$/u, "");

            expect(Exit.isSuccess(exit), label).toBe(true);
            expect(seen.length, label).toBe(2 + drawn.pending);

            seen.forEach((one, index) => {
              const path = index === 0 ? "/login/device/code" : "/login/oauth/access_token";
              const each = `${label}: request ${index}`;

              expect(one.method, each).toBe("POST");
              expect(one.url, each).toBe(new URL(`${base}${path}`).href);
              expect(one.headers["accept"], each).toBe("application/json");
              expect(one.headers["content-type"] ?? "", each).toMatch(/^application\/json/u);
              expect(one.headers["authorization"], each).toBeUndefined();
              expect(one.headers["x-github-api-version"], each).toBeUndefined();
              expect(JSON.parse(one.body), each).toStrictEqual(
                index === 0
                  ? {
                      client_id: drawn.options.clientId,
                      ...(drawn.options.scope === undefined ? {} : { scope: drawn.options.scope }),
                    }
                  : {
                      client_id: drawn.options.clientId,
                      device_code: secrets.deviceCode,
                      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
                    },
              );
            });
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 20 } },
  );
});

// L2. Plant: send on the client that follows redirects (the stand-in sees the redirect's target); give a connection failure
// mayHaveApplied false; resend a poll after a connection failure (the stand-in sees a third request).
describe("L2, what is not followed or resent", () => {
  it.effect.prop(
    "L2 property: a 3xx to either device request is not followed, so the stand-in sees it once and the flow fails as an Undecodable answer named by that request; a request that gets no answer fails as Unavailable that may have applied, and is not sent again",
    { drawn: drawnLive },
    ({ drawn }) =>
      Effect.gen(function* () {
        const secrets = secretsOf(drawn.marker, drawn.host);
        const web = `https://${drawn.address.host}`;
        const redirect: Answer = {
          status: drawn.pending === 0 ? 302 : 307,
          headers: { location: `https://far.${drawn.host}/login/device/code` },
          body: undefined,
        };

        for (const [name, at, operation] of [
          ["the code request", 0, CODE_ROUTE],
          ["the token request", 1, TOKEN_ROUTE],
        ] as const) {
          for (const [kind, answer] of [
            ["a redirect", redirect],
            ["no answer", "no answer"],
          ] as const) {
            const client = standIn((index) =>
              index === at ? answer : { status: 200, body: codeBody(secrets) },
            );
            const exit = yield* live(
              flowItems(drawn.options),
              new GitHub.Login.Injected(),
              settingsFor(web, "https://api.github.com"),
              client.layer,
            );
            const label = `${name}, ${kind}`;

            expect(client.seen().length, `${label}: sent once`).toBe(at + 1);
            expect(failureOf(exit), label).toMatchObject(
              kind === "a redirect"
                ? { operation, reason: { _tag: "Undecodable", side: "answer" } }
                : { operation, reason: { _tag: "Unavailable", mayHaveApplied: true } },
            );
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 20 } },
  );
});

const drawnLimit = Arbitrary.all({
  marker: word,
  host,
  options,
  wait: between(1, 600),
  kind: pick(["retry-after", "spent"] as const),
});

// L3. Plant: skip `limit.pass` on the device sender (a 429 fails as a ClientError); skip `limit.sending` (a 429 within the budget
// fails at once); name the limit by the API route (the operation is off).
describe("L3, a rate limit on a poll", () => {
  it.effect.prop(
    "L3 property: a 429 on a poll is waited out within github.longest-wait and the poll is sent again, and the token comes; past that budget the stream fails RateLimited named by the token request",
    { drawn: drawnLimit },
    ({ drawn }) =>
      Effect.gen(function* () {
        const secrets = secretsOf(drawn.marker, drawn.host);
        const limited: Answer = {
          status: 429,
          headers: { "retry-after": String(drawn.wait) },
          body: { message: "You have exceeded a secondary rate limit." },
        };
        const answer = (index: number): Answer =>
          index === 0
            ? { status: 200, body: codeBody(secrets) }
            : index === 1
              ? limited
              : { status: 200, body: { access_token: secrets.accessToken, token_type: "bearer" } };

        const within = standIn(answer);
        const waited = yield* live(
          flowItems(drawn.options),
          new GitHub.Login.Injected(),
          settingsFor(`https://${drawn.host}`, "https://api.github.com", "15 minutes"),
          within.layer,
        );

        expect(Exit.isSuccess(waited), "within the budget").toBe(true);
        expect(within.seen().length, "the poll is sent again").toBe(3);
        expect(within.seen()[2]?.url, "to the token request").toMatch(
          /\/login\/oauth\/access_token$/u,
        );

        const past = standIn(answer);
        const failed = yield* live(
          flowItems(drawn.options),
          new GitHub.Login.Injected(),
          settingsFor(`https://${drawn.host}`, "https://api.github.com", "0 seconds"),
          past.layer,
        );

        expect(past.seen().length, "past the budget: no resend").toBe(2);
        expect(failureOf(failed), "past the budget").toMatchObject({
          _tag: "RateLimited",
          operation: TOKEN_ROUTE,
        });
      }),
    { arbitrary: { seed: SEED, runs: 20 } },
  );
});

/** A reply in GitHub's own form, as the stand-in sends it: its status, headers and body text. */
const asAnswer = (reply: GitHub.Reply): Answer => ({
  status: reply.status,
  headers: reply.headers,
  text: reply.body,
});

/** Whether a reply can go through the stand-in: `Response` takes no status under 200, and no body with 204, 205 or 304. */
const sendable = (reply: GitHub.Reply): boolean =>
  reply.status >= 200 && ![204, 205, 304].includes(reply.status);

/** Runs the flow over the live Layer and reads the Clock when it ends: its exit, and that time from `start`. */
const timedFlow = (given: { readonly clientId: string; readonly scope?: string }, start: number) =>
  Effect.exit(flowItems(given)).pipe(
    Effect.flatMap((flow) =>
      Effect.map(Clock.currentTimeMillis, (end) => ({ flow, end: end - start })),
    ),
  );

// D5 through the live Layer. Plant: let a rate-limit wait run past the deadline (a resend at or past the expiry is seen, and
// the run fails RateLimited, not Expired).
describe("D5, the code runs out, through the live Layer", () => {
  it.effect.prop(
    "D5 property, live: a 429 whose wait ends at or past the code's expiry sends no request at or after it and the stream fails with DeviceFlowEnded Expired at the expiry; a 429 whose wait ends inside it is sent again once the wait is over, and the token comes",
    { drawn: nearExpiry },
    ({ drawn }) =>
      Effect.gen(function* () {
        for (const each of expiryCases(drawn)) {
          const client = standIn((index) => asAnswer(each.answer(index)));
          const start = yield* Clock.currentTimeMillis;
          const exit = yield* live(
            timedFlow(drawn.options, start),
            new GitHub.Login.Injected(),
            settingsFor(`https://${drawn.host}`, "https://api.github.com", "15 minutes"),
            client.layer,
          );
          const sentAt = client.times().map((at) => at - start);
          const ran = Exit.isSuccess(exit) ? exit.value : undefined;

          expect(sentAt.length, `${each.name}: requests`).toBe(each.requests);
          expect(
            sentAt.filter((at) => at >= each.times.expiresIn * 1000),
            `${each.name}: nothing at or past the expiry`,
          ).toEqual([]);
          expect(ran?.end, `${each.name}: when it ends`).toBe(each.endsAt);
          if (each.ends === "Expired") {
            expect(ran === undefined ? undefined : failureOf(ran.flow), each.name).toMatchObject({
              _tag: "DeviceFlowEnded",
              reason: "Expired",
            });
          } else {
            expect(
              ran !== undefined && Exit.isSuccess(ran.flow)
                ? ran.flow.value.map((item) => item._tag)
                : undefined,
              each.name,
            ).toEqual(["ShowCode", "LoggedIn"]);
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 20 } },
  );
});

/** The code answer the token-answer cases start from: GitHub's own, with a one second interval. */
const goodCode = (secrets: ReturnType<typeof secretsOf>): GitHub.Reply =>
  json(codeBody(secrets), 200);

/**
 * (j) and (g) through the live Layer: each bad code answer, and each bad token answer after a good code, that the stand-in can
 * send. Every other poll is pending.
 */
const badAnswers = (secrets: ReturnType<typeof secretsOf>) => [
  ...badCodes(secrets)
    .filter(({ reply }) => sendable(reply))
    .map(({ name, reply }) => ({
      name,
      at: 0,
      operation: CODE_ROUTE,
      code: reply,
      poll: undefined,
    })),
  ...badTokens(secrets)
    .filter(({ reply }) => sendable(reply))
    .map(({ name, reply }) => ({
      name,
      at: 1,
      operation: TOKEN_ROUTE,
      code: goodCode(secrets),
      poll: reply,
    })),
];

/** The stand-in's answers for one bad answer: the code answer, then the bad poll answer, then pending. */
const badScript =
  (
    secrets: ReturnType<typeof secretsOf>,
    bad: { readonly code: GitHub.Reply; readonly poll?: GitHub.Reply | undefined },
  ) =>
  (index: number): Answer =>
    asAnswer(
      index === 0
        ? bad.code
        : index === 1 && bad.poll !== undefined
          ? bad.poll
          : pollReply(secrets, { kind: "pending" }),
    );

// D7 and D8 through the live Layer. Plant: drop the check that the status is 2xx or 4xx (a 302 carrying a good answer reads
// as one).
describe("D7 and D8, a bad answer through the live Layer", () => {
  it.effect.prop(
    "D7 and D8 property, live: each bad code answer, and each bad token answer, a 3xx carrying a good answer among them, fails as an Undecodable answer named by its request, and no request goes after it",
    { drawn: scripts },
    ({ drawn }) =>
      Effect.gen(function* () {
        const secrets = secretsOf(drawn.marker, drawn.host);

        for (const bad of badAnswers(secrets)) {
          const client = standIn(badScript(secrets, bad));
          const exit = yield* live(
            flowItems(drawn.options),
            new GitHub.Login.Injected(),
            settingsFor(`https://${drawn.host}`, "https://api.github.com"),
            client.layer,
          );

          expect(failureOf(exit), bad.name).toMatchObject({
            _tag: "GitHubError",
            operation: bad.operation,
            reason: { _tag: "Undecodable", side: "answer" },
          });
          expect(client.seen().length, `${bad.name}: no request after it`).toBe(bad.at + 1);
        }
      }),
    { arbitrary: { seed: SEED, runs: 20 } },
  );
});

/** The text a span's status holds: its exit's printed cause when it failed. */
const statusText = (span: Tracer.NativeSpan): string =>
  span.status._tag === "Ended" && Exit.isFailure(span.status.exit)
    ? Cause.pretty(span.status.exit.cause)
    : "";

/** The texts a run shows: its failure as JSON, printed, and every text it reaches; each LoggedIn as JSON and as a text. */
const shownBy = (exit: Exit.Exit<ReadonlyArray<Login.ShowCode | Login.LoggedIn>, Failure>) => {
  if (Exit.isSuccess(exit)) {
    return exit.value
      .filter((item) => item._tag === "LoggedIn")
      .flatMap((item) => [JSON.stringify(item), String(item)]);
  }

  const failed = failureOf(exit);

  return [
    Cause.pretty(exit.cause),
    JSON.stringify(failed ?? null),
    ...(typeof failed === "object" && failed !== null ? reachable(failed) : []),
  ];
};

// D9 through the live Layer. The markers are the token, the refresh token, the device code, the user code and the verification
// host GitHub names. web-url's host is left out on purpose: it is a setting, not a secret, as api-url is, and a failed request
// names it the way `send` names api-url's. Plant: log the device request's body (the device code shows); keep the transport's
// cause, request and all, in Unavailable (the device code shows).
describe("D9, nothing secret shows, through the live Layer", () => {
  it.effect.prop(
    "D9 property, live: across every end, every bad code or token answer and a connection failure on each request, no token, refresh token, device code, user code or verification host shows in any span's name, attributes, events or status, in any log line, in the failure as JSON, printed or in any text it reaches, or in LoggedIn as JSON or as a text",
    { drawn: scripts },
    ({ drawn }) =>
      Effect.gen(function* () {
        const secrets = secretsOf(drawn.marker, drawn.host);
        const times = timesOf(drawn);
        const forms = secretTexts(secrets).flatMap(tokenForms);
        const code = codeAnswer(secrets, times);
        const cases: ReadonlyArray<{
          readonly name: string;
          readonly answer: (index: number) => Answer;
        }> = [
          ...endsOf(drawn).map(({ name, end }) => ({
            name,
            answer: (index: number) =>
              asAnswer(index === 0 ? code : pollReply(secrets, drawn.steps[index - 1] ?? end)),
          })),
          ...badAnswers(secrets).map((bad) => ({
            name: bad.name,
            answer: badScript(secrets, bad),
          })),
          { name: "no answer to the code request", answer: () => "no answer" as const },
          {
            name: "no answer to a poll",
            answer: (index: number) => (index === 0 ? asAnswer(code) : ("no answer" as const)),
          },
        ];

        for (const { name, answer } of cases) {
          const client = standIn(answer);
          const recorded = yield* recordedRun(
            live(
              flowItems(drawn.options),
              new GitHub.Login.Injected(),
              settingsFor("https://github.com", "https://api.github.com"),
              client.layer,
            ),
          );
          const exit = Exit.isSuccess(recorded.exit) ? recorded.exit.value : undefined;

          expect(exit, `${name}: the run ended`).toBeDefined();
          expect(
            showsAny(
              [
                ...recorded.spans.flatMap((span) => [spanText(span), statusText(span)]),
                ...recorded.logs,
                ...(exit === undefined ? [] : shownBy(exit)),
              ],
              forms,
            ),
            name,
          ).toEqual([]);
        }
      }),
    { arbitrary: { seed: SEED, runs: 20 } },
  );
});

const GetUser = GitHub.route("GET /user", { success: Schema.Struct({ login: Schema.String }) });

// T1, the live half. Plant: `call` drops `options.token` for the login's own (the plain token's bearer goes); send REST to
// web-url (the call's URL is on the web host).
describe("T1, the token is used for one call", () => {
  it.effect.prop(
    "T1 property: through the live Layer, the access token a flow gives, passed as one GET /user's token, goes as Authorization: Bearer <token> to api-url, not web-url, under every login",
    { drawn: drawnLive },
    ({ drawn }) =>
      Effect.gen(function* () {
        const secrets = secretsOf(drawn.marker, drawn.host);
        const web = `https://web.${drawn.address.host}`;
        const api = `https://api.${drawn.address.host}/api/v3`;

        for (const { name, login } of loginsFor(drawn.marker)) {
          const client = standIn((index, one) =>
            one.url.endsWith("/user")
              ? { status: 200, body: { login: "octocat" } }
              : index === 0
                ? { status: 200, body: codeBody(secrets) }
                : {
                    status: 200,
                    body: { access_token: secrets.accessToken, token_type: "bearer" },
                  },
          );
          const program = Effect.gen(function* () {
            const items = yield* flowItems(drawn.options);
            const last = items.at(-1);

            if (last?._tag !== "LoggedIn") return yield* Effect.die("no token was given");

            return yield* GitHub.call(GetUser, {}, { token: last.tokens.accessToken });
          });
          const exit: Exit.Exit<{ readonly login: string }, Failure> = yield* live(
            program,
            login,
            settingsFor(web, api),
            client.layer,
          );
          const call = client.seen().at(-1);

          expect(exit, name).toEqual(Exit.succeed({ login: "octocat" }));
          expect(call?.url, name).toBe(`${api}/user`);
          expect(call?.headers["authorization"], name).toBe(`Bearer ${secrets.accessToken}`);
          expect(
            client
              .seen()
              .slice(0, -1)
              .every((one) => one.url.startsWith(`${web}/`)),
            `${name}: the device requests to web-url`,
          ).toBe(true);
        }
      }),
    { arbitrary: { seed: SEED, runs: 20 } },
  );
});
