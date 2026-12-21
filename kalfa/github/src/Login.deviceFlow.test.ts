// The device flow of ticket 1958, `GitHub.Login.deviceFlow`, on a `GitHub` service made by hand that answers from a script and on
// the fake: D1 to D9, F1, SP1 and T1's fake half, all on `TestClock`. Nothing calls the real GitHub, and every token, code and
// host is a text made from a drawn marker. The live sender's laws are in GitHubLive.deviceFlow.test.ts, the types in
// Login.types.test.ts, and the load order in Login.load.test.ts.
import { describe, expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Cause,
  DateTime,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Predicate,
  Redacted,
  Schema,
  Stream,
  Tracer,
} from "effect";
import { TestClock } from "effect/testing";

import {
  CODE_ROUTE,
  codeAnswer,
  deviceCodeOf,
  endsOf,
  expected,
  failureOf,
  isGitHubError,
  pollReply,
  pollTimes,
  type Run,
  runScript,
  runUnder,
  scripted,
  scripts,
  secretsOf,
  secretTexts,
  type Sent,
  type Step,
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
} from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { showsAny } from "./GitHubLive.test-support.ts";
import * as Login from "./Login.ts";
import * as GitHubTest from "./TestGitHub.ts";

const RUNS = 40;

/** Whether a script's end gives a token. */
const givesToken = (kind: string): boolean => kind === "lasting" || kind === "expiring";

/** (h) The three slow-downs, first in the script so the "above" one is above whatever came before: none, 1 second, a minute. */
const SLOW_DOWNS: ReadonlyArray<Step> = [
  { kind: "slowDown" },
  { kind: "slowDown", interval: 1 },
  { kind: "slowDown", interval: 60 },
];

// D1. Plant: send the first AskToken before giving ShowCode (sentBefore is 2); give ShowCode again on each poll (three items).
describe("D1, what the stream gives", () => {
  it.effect.prop(
    "D1 property: for every end, the stream gives ShowCode first, when only the code request has gone, with GitHub's user code, address and the Clock's expiry; then LoggedIn once when GitHub gives a token, and nothing else; the code request carries the client id and the scope as given, each poll the client id and GitHub's device code, and no REST request goes",
    { drawn: scripts },
    ({ drawn }) =>
      Effect.gen(function* () {
        const secrets = secretsOf(drawn.marker, drawn.host);
        const times = timesOf(drawn);

        for (const { name, end } of endsOf(drawn)) {
          const run = yield* runScript(drawn.options, secrets, times, drawn.steps, end);
          const model = expected(times, drawn.steps, end);

          expect(
            run.items.map((each) => each.item._tag),
            name,
          ).toEqual(givesToken(end.kind) ? ["ShowCode", "LoggedIn"] : ["ShowCode"]);
          expect(run.items[0]?.sentBefore, `${name}: only the code request had gone`).toBe(1);

          const shown = run.items[0]?.item;

          expect(shown, name).toMatchObject({
            _tag: "ShowCode",
            userCode: secrets.userCode,
            address: `https://${secrets.verificationHost}/login/device`,
          });
          if (shown?._tag === "ShowCode") {
            expect(DateTime.toEpochMillis(shown.expiresAt), `${name}: expiry`).toBe(
              run.start + times.expiresIn * 1000,
            );
          }

          const [first, ...polls] = run.sent;

          expect(first?.request, `${name}: the code request`).toEqual(
            GitHub.DeviceFlowRequest.AskCode(drawn.options),
          );
          expect(polls.length, `${name}: one request per poll`).toBe(model.polls.length);
          for (const poll of polls) {
            expect(poll.request._tag, name).toBe("AskToken");
            expect(poll.request._tag === "AskToken" ? poll.request.clientId : undefined, name).toBe(
              drawn.options.clientId,
            );
            expect(deviceCodeOf(poll.request), name).toBe(secrets.deviceCode);
          }
          expect(run.rest, `${name}: no REST request`).toBe(0);
          expect(Exit.isSuccess(run.exit), name).toBe(givesToken(end.kind));
        }
      }),
    { arbitrary: { seed: SEED, runs: RUNS } },
  );
});

// D2 and D3. Plant: sleep interval - 1 second (every time is one early); poll right after the code with no sleep (the first is 0);
// add 5 seconds for one poll only after a slow-down (the next poll is back on the old interval); ignore the body's interval (the
// "a minute" slow-down waits 5 more, not 60); read GitHub's OAuth answers only at 200 (the 400 variant fails at its first pending).
describe("D2 and D3, when each poll goes", () => {
  it.effect.prop(
    "D2 and D3 property: each poll goes exactly the interval after the request before it, 5 seconds when GitHub names none; after each slow-down every later wait is the larger of the last plus 5 and the body's interval, for a slow-down with none, one below and one above; GitHub's OAuth answers read the same at 200 and at 400, as RFC 8628 sends them",
    { drawn: scripts },
    ({ drawn }) =>
      Effect.gen(function* () {
        const secrets = secretsOf(drawn.marker, drawn.host);
        const times = timesOf(drawn);
        const steps = [...SLOW_DOWNS, ...drawn.steps];

        for (const { name, end } of endsOf(drawn)) {
          const model = expected(times, steps, end);
          const run = yield* runScript(drawn.options, secrets, times, steps, end);

          expect(run.sent[0]?.at, `${name}: the code request at the start`).toBe(0);
          expect(pollTimes(run), name).toEqual(model.polls);
        }

        // The same script with every OAuth answer at 400.
        const end = endsOf(drawn)[0]?.end ?? { kind: "lasting" };
        const model = expected(times, steps, end);
        const sent: Array<Sent> = [];
        const rest = { count: 0 };
        const at400 = (step: Step | typeof end) => {
          const reply = pollReply(secrets, step);
          return step.kind === "pending" || step.kind === "slowDown"
            ? { ...reply, status: 400 }
            : reply;
        };
        const run = yield* runUnder(
          Login.deviceFlow(drawn.options),
          scripted(
            codeAnswer(secrets, times),
            (index) => at400(index < steps.length ? (steps[index] ?? end) : end),
            sent,
            rest,
          ),
          sent,
          rest,
        );

        expect(pollTimes(run), "400: the same polls").toEqual(model.polls);
        expect(Exit.isSuccess(run.exit), "400: the token comes").toBe(true);
      }),
    { arbitrary: { seed: SEED, runs: RUNS } },
  );
});

// D4. Plant: swap Expired and Denied; map both to GitHubError; keep polling after either (a further request is seen).
describe("D4, GitHub's own ends", () => {
  it.effect.prop(
    "D4 property: expired_token fails the stream with DeviceFlowEnded Expired and access_denied with Denied, and nothing is sent after either",
    { drawn: scripts },
    ({ drawn }) =>
      Effect.gen(function* () {
        const secrets = secretsOf(drawn.marker, drawn.host);
        const times = timesOf(drawn);

        for (const [kind, reason] of [
          ["expired", "Expired"],
          ["denied", "Denied"],
        ] as const) {
          const end = { kind };
          const run = yield* runScript(drawn.options, secrets, times, drawn.steps, end);
          const failed = failureOf(run);

          expect(Predicate.isTagged(failed, "DeviceFlowEnded"), kind).toBe(true);
          expect(failed, kind).toMatchObject({ reason });
          expect(run.sent.length, `${kind}: nothing after it`).toBe(
            1 + expected(times, drawn.steps, end).polls.length,
          );
        }
      }),
    { arbitrary: { seed: SEED, runs: RUNS } },
  );
});

const drawnExpiry = Arbitrary.all({
  script: scripts,
  expiresIn: between(1, 300),
  interval: between(1, 10),
});

// D5. Plant: keep polling past the deadline, as Octokit does (a request at or after expiresAt is seen, and the run never ends
// Expired).
describe("D5, the code runs out", () => {
  it.effect.prop(
    "D5 property: when the Clock reaches the code's expiry while GitHub still says pending, no request goes at or after it, and the stream fails with DeviceFlowEnded Expired; an expiry shorter than the interval sends no poll at all",
    { drawn: drawnExpiry },
    ({ drawn }) =>
      Effect.gen(function* () {
        const secrets = secretsOf(drawn.script.marker, drawn.script.host);
        const times = { expiresIn: drawn.expiresIn, interval: drawn.interval };
        const end = { kind: "pendingForever" } as const;
        const run = yield* runScript(drawn.script.options, secrets, times, [], end);

        expect(pollTimes(run)).toEqual(expected(times, [], end).polls);
        expect(
          run.sent.filter((each) => each.at >= drawn.expiresIn * 1000),
          "nothing at or past the expiry",
        ).toEqual([]);
        expect(failureOf(run)).toMatchObject({ _tag: "DeviceFlowEnded", reason: "Expired" });
      }),
    { arbitrary: { seed: SEED, runs: RUNS } },
  );
});

// D6. Plant: treat an unknown code as pending (a further request is seen); name the failure with api-url's route text; give a
// 5xx mayHaveApplied false; read device_flow_disabled on the code request as pending.
describe("D6, other failures", () => {
  it.effect.prop(
    "D6 property: another OAuth code fails as GitHubError with a ClientError of GitHub's status, its code in errors, its description and address; a 4xx with GitHub's error body as a ClientError; a 5xx as a ServerError that may have applied; a 429 as RateLimited; each named by GitHub's route text, each within the one poll; and an OAuth code or a 4xx on the code request fails the same, before any poll",
    { drawn: scripts },
    ({ drawn }) =>
      Effect.gen(function* () {
        const secrets = secretsOf(drawn.marker, drawn.host);
        const times = timesOf(drawn);

        for (const { name, end } of endsOf(drawn)) {
          if (
            end.kind !== "otherCode" &&
            end.kind !== "clientError" &&
            end.kind !== "serverError" &&
            end.kind !== "rateLimited"
          ) {
            continue;
          }

          const run = yield* runScript(drawn.options, secrets, times, drawn.steps, end);
          const failed = failureOf(run);

          expect(run.sent.length, `${name}: within the one poll`).toBe(
            1 + expected(times, drawn.steps, end).polls.length,
          );
          expect(failed, name).toMatchObject({ operation: TOKEN_ROUTE });

          if (end.kind === "otherCode") {
            expect(isGitHubError(failed) ? failed.reason : undefined, name).toEqual(
              new GitHub.ClientError({
                status: 200,
                errors: end.code,
                ...(end.description === undefined ? {} : { message: end.description }),
                ...(end.uri === undefined ? {} : { documentationUrl: end.uri }),
              }),
            );
          } else if (end.kind === "clientError") {
            expect(isGitHubError(failed) ? failed.reason : undefined, name).toEqual(
              new GitHub.ClientError({
                status: end.status,
                message: end.message,
                documentationUrl: "https://docs.github.com/rest",
              }),
            );
          } else if (end.kind === "serverError") {
            expect(isGitHubError(failed) ? failed.reason : undefined, name).toEqual(
              new GitHub.ServerError({ status: end.status, mayHaveApplied: true }),
            );
          } else {
            expect(failed?._tag, name).toBe("RateLimited");
          }
        }

        for (const [name, code] of [
          ["the code request: an OAuth code", json({ error: "device_flow_disabled" })],
          ["the code request: a 4xx", json({ message: "Not Found" }, drawn.status4xx)],
        ] as const) {
          const sent: Array<Sent> = [];
          const rest = { count: 0 };
          const run = yield* runUnder(
            Login.deviceFlow(drawn.options),
            scripted(code, () => json({ error: "authorization_pending" }), sent, rest),
            sent,
            rest,
          );
          const failed = failureOf(run);

          expect(run.items, `${name}: nothing given`).toEqual([]);
          expect(run.sent.length, `${name}: no poll`).toBe(1);
          expect(failed, name).toMatchObject({
            operation: CODE_ROUTE,
            reason: { _tag: "ClientError", status: code.status },
          });
        }
      }),
    { arbitrary: { seed: SEED, runs: RUNS } },
  );
});

/** (j) Code answers that read as JSON but fail a later check, each made from a draw's secrets. */
const badCodes = (
  secrets: ReturnType<typeof secretsOf>,
): ReadonlyArray<{ readonly name: string; readonly reply: GitHub.Reply }> => {
  const good = {
    device_code: secrets.deviceCode,
    user_code: secrets.userCode,
    verification_uri: `https://${secrets.verificationHost}/login/device`,
    expires_in: 900,
    interval: 5,
  };
  const { device_code: _device, ...noDevice } = good;
  const { user_code: _user, ...noUser } = good;
  const { verification_uri: _address, ...noAddress } = good;
  const { expires_in: _expires, ...noExpiry } = good;

  return [
    {
      name: "j: an http address",
      reply: json({ ...good, verification_uri: `http://${secrets.verificationHost}/login/device` }),
    },
    {
      name: "j: a javascript: address",
      reply: json({ ...good, verification_uri: `javascript:alert('${secrets.userCode}')` }),
    },
    {
      name: "j: an address that is no URL",
      reply: json({ ...good, verification_uri: `${secrets.verificationHost} login` }),
    },
    { name: "j: no address", reply: json(noAddress) },
    { name: "j: interval 0", reply: json({ ...good, interval: 0 }) },
    { name: "j: a negative interval", reply: json({ ...good, interval: -5 }) },
    { name: "j: a part interval", reply: json({ ...good, interval: 2.5 }) },
    { name: "j: expires_in 0", reply: json({ ...good, expires_in: 0 }) },
    { name: "j: expires_in as text", reply: json({ ...good, expires_in: "900" }) },
    { name: "j: no expires_in", reply: json(noExpiry) },
    { name: "j: no device code", reply: json(noDevice) },
    { name: "j: an empty device code", reply: json({ ...good, device_code: "" }) },
    { name: "j: no user code", reply: json(noUser) },
    {
      name: "j: not JSON",
      reply: { status: 200, headers: {}, body: `<p>${secrets.userCode}</p>` },
    },
    {
      name: "j: a redirect",
      reply: { status: 302, headers: { location: "https://x.test" }, body: "" },
    },
  ];
};

/** (g) Token answers whose access token reads but another field does not, and the other half-built answers. */
const badTokens = (
  secrets: ReturnType<typeof secretsOf>,
): ReadonlyArray<{ readonly name: string; readonly reply: GitHub.Reply }> => {
  const full = {
    access_token: secrets.accessToken,
    expires_in: 28_800,
    refresh_token: secrets.refreshToken,
    refresh_token_expires_in: 15_897_600,
    token_type: "bearer",
    scope: "",
  };
  const { refresh_token: _refresh, ...noRefresh } = full;
  const { expires_in: _expires, ...noExpiry } = full;
  const { refresh_token_expires_in: _refreshExpiry, ...noRefreshExpiry } = full;

  return [
    { name: "g: expires_in without a refresh token", reply: json(noRefresh) },
    { name: "g: a refresh token without expires_in", reply: json(noExpiry) },
    { name: "g: no refresh token expiry", reply: json(noRefreshExpiry) },
    { name: "g: expires_in as text", reply: json({ ...full, expires_in: "28800" }) },
    { name: "g: a negative expires_in", reply: json({ ...full, expires_in: -1 }) },
    { name: "g: a refresh token as a number", reply: json({ ...full, refresh_token: 7 }) },
    {
      name: "g: an empty access token",
      reply: json({ access_token: "", token_type: "bearer", scope: secrets.refreshToken }),
    },
    {
      name: "g: no access token",
      reply: json({ token_type: "bearer", scope: secrets.accessToken }),
    },
  ];
};

/** Runs the flow with a code answer and one poll answer, every later poll pending. */
const runOne = (
  given: { readonly clientId: string; readonly scope?: string },
  code: GitHub.Reply,
  poll: GitHub.Reply,
): Effect.Effect<Run> => {
  const sent: Array<Sent> = [];
  const rest = { count: 0 };

  return runUnder(
    Login.deviceFlow(given),
    scripted(
      code,
      (index) => (index === 0 ? poll : json({ error: "authorization_pending" })),
      sent,
      rest,
    ),
    sent,
    rest,
  );
};

/** The texts a failure shows: as JSON, as Cause.pretty prints it, and every text it reaches, a kept cause's included. */
const failureTexts = (run: Run): ReadonlyArray<string> => {
  const failed = failureOf(run);

  return Exit.isFailure(run.exit)
    ? [
        Cause.pretty(run.exit.cause),
        JSON.stringify(failed ?? null),
        ...(failed === undefined ? [] : reachable(failed)),
      ]
    : [];
};

// D7. Plant: accept interval 0; skip the https check on the address; keep the SchemaError as the cause.
describe("D7, a code answer that does not read", () => {
  it.effect.prop(
    "D7 property: a code answer that is not JSON, a redirect, or JSON with an address that is not https, an interval or expiry that is not a whole number above 0, or no device or user code, fails as GitHubError with an Undecodable answer named by the code request, before anything is given or any poll goes, and holds no part of the answer",
    { drawn: scripts },
    ({ drawn }) =>
      Effect.gen(function* () {
        const secrets = secretsOf(drawn.marker, drawn.host);

        for (const { name, reply } of badCodes(secrets)) {
          const run = yield* runOne(drawn.options, reply, pollReply(secrets, { kind: "lasting" }));
          const failed = failureOf(run);

          expect(run.items, `${name}: nothing given`).toEqual([]);
          expect(run.sent.length, `${name}: no poll`).toBe(1);
          expect(failed, name).toMatchObject({
            _tag: "GitHubError",
            operation: CODE_ROUTE,
            reason: { _tag: "Undecodable", side: "answer" },
          });
          expect(
            showsAny(failureTexts(run), secretTexts(secrets).flatMap(tokenForms)),
            `${name}: no part of the answer`,
          ).toEqual([]);
        }
      }),
    { arbitrary: { seed: SEED, runs: RUNS } },
  );
});

// D8. Plant: keep the SchemaError as the cause (its issue reaches the answer, and so the token); build Expiring with no refresh token (the half answer gives a
// token); measure expiry from the code request (the time is off by the polls' waits).
describe("D8, the token answer", () => {
  it.effect.prop(
    "D8 property: a complete token answer gives Lasting or Expiring as GitHub sent it, the expiries the Clock at the answer plus each expires_in; a half-built or ill-typed one fails as an Undecodable answer named by the token request whose message, printed cause and every text it reaches hold no part of any token",
    { drawn: scripts },
    ({ drawn }) =>
      Effect.gen(function* () {
        const secrets = secretsOf(drawn.marker, drawn.host);
        const times = timesOf(drawn);

        for (const { name, end } of endsOf(drawn)) {
          if (end.kind !== "lasting" && end.kind !== "expiring") continue;

          const run = yield* runScript(drawn.options, secrets, times, drawn.steps, end);
          const given = run.items[1]?.item;
          const at = run.start + (pollTimes(run).at(-1) ?? 0) * 1000;

          expect(given?._tag, name).toBe("LoggedIn");

          const tokens = given?._tag === "LoggedIn" ? given.tokens : undefined;

          expect(tokens?._tag, name).toBe(end.kind === "lasting" ? "Lasting" : "Expiring");
          expect(tokens === undefined ? undefined : Redacted.value(tokens.accessToken), name).toBe(
            secrets.accessToken,
          );
          if (tokens?._tag === "Expiring" && end.kind === "expiring") {
            expect(Redacted.value(tokens.refreshToken), name).toBe(secrets.refreshToken);
            expect(DateTime.toEpochMillis(tokens.expiresAt), `${name}: expiry`).toBe(
              at + end.expiresIn * 1000,
            );
            expect(
              DateTime.toEpochMillis(tokens.refreshTokenExpiresAt),
              `${name}: refresh expiry`,
            ).toBe(at + end.refreshExpiresIn * 1000);
          }
        }

        for (const { name, reply } of badTokens(secrets)) {
          const run = yield* runOne(drawn.options, codeAnswer(secrets, times), reply);
          const failed = failureOf(run);

          expect(failed, name).toMatchObject({
            _tag: "GitHubError",
            operation: TOKEN_ROUTE,
            reason: { _tag: "Undecodable", side: "answer" },
          });
          expect(run.sent.length, `${name}: within the one poll`).toBe(2);
          expect(
            showsAny(
              failureTexts(run),
              [secrets.accessToken, secrets.refreshToken].flatMap(tokenForms),
            ),
            `${name}: no part of a token`,
          ).toEqual([]);
        }
      }),
    { arbitrary: { seed: SEED, runs: RUNS } },
  );
});

/** The text a span's status holds: its exit's printed cause when it failed. */
const statusText = (span: Tracer.NativeSpan): string =>
  span.status._tag === "Ended" && Exit.isFailure(span.status.exit)
    ? Cause.pretty(span.status.exit.cause)
    : "";

// D9. Plant: annotate the flow's span with the user code; let LoggedIn hold the token as a plain string; log the device code.
describe("D9, nothing secret shows", () => {
  it.effect.prop(
    "D9 property: across every end, every bad code answer and every bad token answer, no token, refresh token, device code, user code or verification host shows in any span's name, attributes, events or status, in any log line, in the failure as JSON or printed, or in LoggedIn as JSON or as a text",
    { drawn: scripts },
    ({ drawn }) =>
      Effect.gen(function* () {
        const secrets = secretsOf(drawn.marker, drawn.host);
        const times = timesOf(drawn);
        const forms = secretTexts(secrets).flatMap(tokenForms);
        const cases: ReadonlyArray<{ readonly name: string; readonly run: Effect.Effect<Run> }> = [
          ...endsOf(drawn).map(({ name, end }) => ({
            name,
            run: runScript(drawn.options, secrets, times, drawn.steps, end),
          })),
          ...badCodes(secrets).map(({ name, reply }) => ({
            name,
            run: runOne(drawn.options, reply, pollReply(secrets, { kind: "lasting" })),
          })),
          ...badTokens(secrets).map(({ name, reply }) => ({
            name,
            run: runOne(drawn.options, codeAnswer(secrets, times), reply),
          })),
        ];

        for (const { name, run } of cases) {
          const recorded = yield* recordedRun(run);
          const result = Exit.isSuccess(recorded.exit) ? recorded.exit.value : undefined;
          const given = (result?.items ?? [])
            .map((each) => each.item)
            .filter((item) => item._tag === "LoggedIn")
            .flatMap((item) => [JSON.stringify(item), String(item)]);

          expect(result, name).toBeDefined();
          expect(
            showsAny(
              [
                ...recorded.spans.flatMap((span) => [spanText(span), statusText(span)]),
                ...recorded.logs,
                ...(result === undefined ? [] : failureTexts(result)),
                ...given,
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

// SP1. Plant: count slow-downs as polls; skip the child span on the code request; write ended on a 5xx.
describe("SP1, the spans", () => {
  it.effect.prop(
    "SP1 property: one github.deviceFlow span per run with kalfa.github.polls and kalfa.github.slow_downs equal to the script's counts and kalfa.github.ended only when it ran out or was denied; one child github.call per request, a POST with GitHub's route text and the reply's status",
    { drawn: scripts },
    ({ drawn }) =>
      Effect.gen(function* () {
        const secrets = secretsOf(drawn.marker, drawn.host);
        const times = timesOf(drawn);
        const steps = [...SLOW_DOWNS, ...drawn.steps];

        for (const { name, end } of [
          ...endsOf(drawn),
          { name: "f: never authorized", end: { kind: "pendingForever" } as const },
        ]) {
          const model = expected(times, steps, end);
          const recorded = yield* recordedRun(runScript(drawn.options, secrets, times, steps, end));
          const flows = recorded.spans.filter((span) => span.name === "github.deviceFlow");
          const flow = flows[0];

          expect(flows.length, `${name}: one flow span`).toBe(1);
          expect(flow?.attributes.get("kalfa.github.polls"), name).toBe(model.polls.length);
          expect(flow?.attributes.get("kalfa.github.slow_downs"), name).toBe(model.slowDowns);
          expect(flow?.attributes.get("kalfa.github.ended"), name).toBe(
            model.end.kind === "expired"
              ? "expired"
              : model.end.kind === "denied"
                ? "denied"
                : undefined,
          );

          const calls = recorded.spans.filter((span) => span.name === "github.call");

          expect(calls.length, `${name}: one call span per request`).toBe(1 + model.polls.length);
          calls.forEach((call, index) => {
            const label = `${name}: request ${index}`;

            expect(Option.getOrUndefined(call.parent), label).toBe(flow);
            expect(call.attributes.get("http.request.method"), label).toBe("POST");
            expect(call.attributes.get("kalfa.github.operation"), label).toBe(
              index === 0 ? CODE_ROUTE : TOKEN_ROUTE,
            );

            const step = index === 0 ? undefined : (steps[index - 1] ?? end);
            const status = step === undefined ? 200 : pollReply(secrets, step).status;

            expect(call.attributes.get("http.response.status_code"), label).toBe(status);
          });
        }
      }),
    { arbitrary: { seed: SEED, runs: 20 } },
  );
});

const GetUser = GitHub.route("GET /user", { success: Schema.Struct({ login: Schema.String }) });

// F1. Plant: fall back to `send` with a made-up route when the service has no device sender (the REST count is 1); make the
// fake's missing answer a 404 (the run fails, not dies).
describe("F1, a service with no device flow", () => {
  it.effect.prop(
    "F1 property: the fake with no device flow answer dies naming the device flow and no value; a hand-built service with no device sender makes the stream die naming it before anything is sent",
    { drawn: scripts },
    ({ drawn }) =>
      Effect.gen(function* () {
        const fake = yield* Login.deviceFlow(drawn.options).pipe(
          Stream.runCollect,
          Effect.provide(GitHubTest.layer([])),
          Effect.exit,
        );

        expect(Exit.hasDies(fake), "the fake dies").toBe(true);
        if (Exit.isFailure(fake)) {
          const said = Cause.pretty(fake.cause);

          expect(said).toContain("no fake answer covers the device flow");
          expect(said).toContain("GitHubTest.answerDeviceFlow");
          expect(showsAny([said], [drawn.options.clientId]), "no value").toEqual([]);
        }

        let rest = 0;
        const bare = Layer.succeed(GitHub.GitHub, {
          send: () =>
            Effect.sync(() => {
              rest++;
            }).pipe(Effect.andThen(Effect.die("a REST request"))),
          poll: Duration.seconds(30),
        });
        const missing = yield* Login.deviceFlow(drawn.options).pipe(
          Stream.runCollect,
          Effect.provide(bare),
          Effect.exit,
        );

        expect(Exit.hasDies(missing), "the stream dies").toBe(true);
        if (Exit.isFailure(missing)) {
          expect(Cause.pretty(missing.cause)).toContain("this GitHub service has no device flow");
        }
        expect(rest, "nothing sent").toBe(0);
      }),
    { arbitrary: { seed: SEED, runs: 10 } },
  );
});

// T1, the fake's half. Plant: `call` drops `options.token` for the login's own (the fake sees Auth.Login); the fake's device answer
// ignores its `status` (the 4xx variant reads as a token).
describe("T1, the token is used for one call", () => {
  it.effect.prop(
    "T1 property: on the fake, the access token a flow gives, passed as the token of one GET /user, reaches the fake as Auth.Token with the same value; the fake answers each device request with the status and JSON its function gives",
    { drawn: scripts },
    ({ drawn }) =>
      Effect.gen(function* () {
        const secrets = secretsOf(drawn.marker, drawn.host);
        const times = timesOf(drawn);

        for (const { name, end } of endsOf(drawn).filter((each) => givesToken(each.end.kind))) {
          const asked: Array<GitHub.DeviceFlowRequest> = [];
          const auths: Array<GitHub.Auth> = [];
          const device = GitHubTest.answerDeviceFlow((request) => {
            asked.push(request);
            const reply =
              request._tag === "AskCode"
                ? codeAnswer(secrets, times)
                : pollReply(
                    secrets,
                    asked.length - 2 < drawn.steps.length
                      ? (drawn.steps[asked.length - 2] ?? end)
                      : end,
                  );
            return { status: reply.status, body: JSON.parse(reply.body) };
          });
          const user: GitHubTest.Answer = {
            route: "GET /user",
            reply: (request) => {
              auths.push(request.auth);
              return json({ login: "octocat" });
            },
          };
          const program = Effect.gen(function* () {
            const items = yield* Stream.runCollect(Login.deviceFlow(drawn.options));
            const last = items.at(-1);

            if (last?._tag !== "LoggedIn") return yield* Effect.die("no token was given");

            return yield* GitHub.call(GetUser, {}, { token: last.tokens.accessToken });
          }).pipe(Effect.provide(GitHubTest.layer([device, user], { longestWait: "0 seconds" })));
          const fiber = yield* Effect.forkChild(Effect.exit(program));

          yield* TestClock.adjust(Duration.hours(1));

          const exit = yield* Fiber.join(fiber);

          expect(exit, name).toEqual(Exit.succeed({ login: "octocat" }));
          expect(auths.length, name).toBe(1);
          expect(
            auths[0]?._tag === "Token" ? Redacted.value(auths[0].token) : undefined,
            name,
          ).toBe(secrets.accessToken);
        }

        // The fake keeps the status its function gives: a 4xx with a GitHub body reads as a ClientError.
        const refused = GitHubTest.answerDeviceFlow(() => ({
          status: drawn.status4xx,
          body: { message: "Not Found" },
        }));
        const exit = yield* Login.deviceFlow(drawn.options).pipe(
          Stream.runCollect,
          Effect.provide(GitHubTest.layer([refused], { longestWait: "0 seconds" })),
          Effect.exit,
        );

        expect(Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : undefined).toEqual(
          Option.some(
            new GitHub.GitHubError({
              operation: CODE_ROUTE,
              reason: new GitHub.ClientError({ status: drawn.status4xx, message: "Not Found" }),
            }),
          ),
        );
      }),
    { arbitrary: { seed: SEED, runs: 10 } },
  );
});
