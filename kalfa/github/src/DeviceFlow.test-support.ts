// What the laws of the device flow share (ticket 1958): the generators (a) to (n) of the plans, GitHub's own JSON for each answer,
// a model of when each poll goes out and how the flow ends, and a hand-built `GitHub` service that answers from a script and
// keeps each request with the Clock's time. Each law applies, to each value it draws, one case of every class it names, so every
// case a law must reach is in every run and no run can pass on less. No law calls the real GitHub: every token, code and host is
// a text made from a drawn marker.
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
  Predicate,
  Redacted,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { between, json, text, word } from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { host, pick } from "./GitHubLive.test-support.ts";
import * as limit from "./internal/limit.ts";
import * as Login from "./Login.ts";

/** What the flow may fail with. */
export type Failure = GitHub.GitHubError | GitHub.RateLimited | Login.DeviceFlowEnded;

/** GitHub's route text for the code request, as errors and spans name it. */
export const CODE_ROUTE = "POST /login/device/code";

/** GitHub's route text for the token request, as errors and spans name it. */
export const TOKEN_ROUTE = "POST /login/oauth/access_token";

/** The route text of a device request. */
const routeOf = (request: GitHub.DeviceFlowRequest): string =>
  request._tag === "AskCode" ? CODE_ROUTE : TOKEN_ROUTE;

// ---- markers

/** The texts a run must keep out of every span, log, error and `LoggedIn`: each holds the drawn marker. */
interface Secrets {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly deviceCode: string;
  readonly userCode: string;
  /** The host of the verification address GitHub names. */
  readonly verificationHost: string;
}

/** Letters and digits of a drawn word, after a prefix no message of ours holds, so a marker is never a common text. */
export const markerOf = (drawn: string): string => `qz9${drawn.replace(/[^A-Za-z0-9]/gu, "")}`;

/** The secrets of one run, each a distinct text built on `drawn`. */
export const secretsOf = (drawn: string, onHost: string): Secrets => {
  const marker = markerOf(drawn);

  return {
    accessToken: `ghu_${marker}AT1`,
    refreshToken: `ghr_${marker}RT2`,
    deviceCode: `dc${marker}DC3`,
    userCode: `UC${marker.toUpperCase()}-WDJB`,
    verificationHost: `v${marker.toLowerCase()}.${onHost}`,
  };
};

/** Every secret of a run, for the secrecy laws. */
export const secretTexts = (secrets: Secrets): ReadonlyArray<string> => [
  secrets.accessToken,
  secrets.refreshToken,
  secrets.deviceCode,
  secrets.userCode,
  secrets.verificationHost,
];

// ---- (a) and (b): the caller's options and the code answer

/** (a) A client id, and a scope: absent when the drawn list is empty, else the words joined by a space. */
export const options = Arbitrary.all({
  client: word,
  scopes: Arbitrary.array(pick(["repo", "read:user", "user:email", "gist", "workflow"]), {
    maxLength: 3,
  }),
}).pipe(
  Arbitrary.map(({ client, scopes }) => ({
    clientId: `Iv1.${client.replace(/[^A-Za-z0-9]/gu, "")}x`,
    ...(scopes.length === 0 ? {} : { scope: scopes.join(" ") }),
  })),
);

/** (b) What a code answer says about time: `expires_in` and `interval`, which GitHub may leave out (0 here). */
interface CodeTimes {
  readonly expiresIn: number;
  /** In seconds; absent when GitHub leaves it out, and the flow uses 5. */
  readonly interval?: number;
}

/** (b) The code answer, in GitHub's own JSON. */
export const codeAnswer = (secrets: Secrets, times: CodeTimes): GitHub.Reply =>
  json({
    device_code: secrets.deviceCode,
    user_code: secrets.userCode,
    verification_uri: `https://${secrets.verificationHost}/login/device`,
    expires_in: times.expiresIn,
    ...(times.interval === undefined ? {} : { interval: times.interval }),
  });

// ---- (c), (d), (h), (i): the poll script

/** One answer to a poll that keeps the flow going: (c) pending, or (h) a slow-down with its body interval or none. */
export type Step =
  | { readonly kind: "pending" }
  | { readonly kind: "slowDown"; readonly interval?: number };

/** How a script ends: (d) a token answer, (c) GitHub's own ends, (i) another OAuth code, a 4xx, a 5xx or a 429, or (f) never. */
type End =
  | { readonly kind: "lasting" }
  | { readonly kind: "expiring"; readonly expiresIn: number; readonly refreshExpiresIn: number }
  | { readonly kind: "expired" }
  | { readonly kind: "denied" }
  | {
      readonly kind: "otherCode";
      readonly code: string;
      readonly description?: string;
      readonly uri?: string;
    }
  | { readonly kind: "clientError"; readonly status: number; readonly message: string }
  | { readonly kind: "serverError"; readonly status: number }
  | { readonly kind: "rateLimited" }
  | { readonly kind: "pendingForever" };

/** (i) The OAuth codes GitHub documents that the flow does not handle itself. */
const OTHER_CODES = [
  "incorrect_device_code",
  "device_flow_disabled",
  "unsupported_grant_type",
  "incorrect_client_credentials",
] as const;

/** What one draw of the script holds; the law makes each class of end from it. */
export const scripts = Arbitrary.all({
  marker: word,
  host,
  options,
  expiresIn: between(600, 900),
  interval: between(0, 10),
  steps: Arbitrary.array(
    Arbitrary.all({ slow: between(0, 1), interval: between(0, 30) }).pipe(
      Arbitrary.map(({ slow, interval }): Step =>
        slow === 0
          ? { kind: "pending" }
          : interval === 0
            ? { kind: "slowDown" }
            : { kind: "slowDown", interval },
      ),
    ),
    { maxLength: 4 },
  ),
  accessExpiresIn: between(60, 86_400),
  refreshExpiresIn: between(86_400, 16_000_000),
  unknown: word,
  status4xx: pick([400, 401, 403, 404, 422]),
  status5xx: pick([500, 502, 503]),
  described: between(0, 1),
});

type Drawn = typeof scripts extends Arbitrary.Arbitrary<infer A> ? A : never;

/** The code times of a draw. */
export const timesOf = (drawn: Drawn): CodeTimes => ({
  expiresIn: drawn.expiresIn,
  ...(drawn.interval === 0 ? {} : { interval: drawn.interval }),
});

/** (c) Every end a script may have, each made from one draw, with a name. A 403 is no rate limit: it carries no limit's mark. */
export const endsOf = (
  drawn: Drawn,
): ReadonlyArray<{ readonly name: string; readonly end: End }> => [
  { name: "d: a lasting token", end: { kind: "lasting" } },
  {
    name: "d: an expiring token",
    end: {
      kind: "expiring",
      expiresIn: drawn.accessExpiresIn,
      refreshExpiresIn: drawn.refreshExpiresIn,
    },
  },
  { name: "c: expired_token", end: { kind: "expired" } },
  { name: "c: access_denied", end: { kind: "denied" } },
  ...otherCodesOf(drawn).map((end) => ({ name: `i: ${end.code}`, end })),
  {
    name: "c: a 4xx with GitHub's error body",
    end: { kind: "clientError", status: drawn.status4xx, message: `Bad ${drawn.unknown}` },
  },
  { name: "c: a 5xx", end: { kind: "serverError", status: drawn.status5xx } },
  { name: "c: a 429", end: { kind: "rateLimited" } },
];

/** (i) The other OAuth codes of a draw: GitHub's four, and a drawn word, with a description and an address or none. */
const otherCodesOf = (drawn: Drawn): ReadonlyArray<Extract<End, { readonly kind: "otherCode" }>> =>
  [...OTHER_CODES, `odd_${drawn.unknown.replace(/[^A-Za-z0-9]/gu, "")}`].map((code) =>
    drawn.described === 1
      ? {
          kind: "otherCode",
          code,
          description: `GitHub says ${code}.`,
          uri: "https://docs.github.com/apps/device-flow",
        }
      : { kind: "otherCode", code },
  );

/** The reply to one poll, in GitHub's own JSON: an OAuth answer comes with a 200, as GitHub sends it when asked for JSON. */
export const pollReply = (secrets: Secrets, step: Step | End): GitHub.Reply => {
  switch (step.kind) {
    case "pending":
    case "pendingForever":
      return json({
        error: "authorization_pending",
        error_description: "The authorization request is still pending.",
        error_uri: "https://docs.github.com/developers/apps/authorizing-oauth-apps",
      });
    case "slowDown":
      return json({
        error: "slow_down",
        error_description: "Too many requests have been made in the same timeframe.",
        ...(step.interval === undefined ? {} : { interval: step.interval }),
      });
    case "lasting":
      return json({ access_token: secrets.accessToken, token_type: "bearer", scope: "" });
    case "expiring":
      return json({
        access_token: secrets.accessToken,
        expires_in: step.expiresIn,
        refresh_token: secrets.refreshToken,
        refresh_token_expires_in: step.refreshExpiresIn,
        token_type: "bearer",
        scope: "",
      });
    case "expired":
      return json({ error: "expired_token", error_description: "The device code has expired." });
    case "denied":
      return json({ error: "access_denied", error_description: "The user has denied access." });
    case "otherCode":
      return json({
        error: step.code,
        ...(step.description === undefined ? {} : { error_description: step.description }),
        ...(step.uri === undefined ? {} : { error_uri: step.uri }),
      });
    case "clientError":
      return json(
        { message: step.message, documentation_url: "https://docs.github.com/rest" },
        step.status,
      );
    case "serverError":
      return text("", step.status);
    case "rateLimited":
      return json({ message: "API rate limit exceeded" }, 429);
  }
};

// ---- the model

/** What a script must do, by the RFC's rules: when each poll goes out (seconds from the code request), and how it ends. */
interface Expected {
  readonly polls: ReadonlyArray<number>;
  readonly slowDowns: number;
  /** The end the last poll met, or `expired` when the clock reached `expires_in` first. */
  readonly end: End;
}

/** The model: each poll waits the interval; a slow-down raises it to the larger of itself plus 5 and the body's; none at or past expiry. */
export const expected = (times: CodeTimes, steps: ReadonlyArray<Step>, end: End): Expected => {
  const polls: Array<number> = [];
  let interval = times.interval ?? 5;
  let at = 0;
  let slowDowns = 0;

  for (let index = 0; ; index++) {
    at += interval;

    if (at >= times.expiresIn) {
      return { polls, slowDowns, end: { kind: "expired" } };
    }

    polls.push(at);

    const step: Step | End = index < steps.length ? (steps[index] ?? end) : end;

    if (step.kind === "slowDown") {
      interval = Math.max(interval + 5, step.interval ?? 0);
      slowDowns++;
    } else if (step.kind !== "pending" && step.kind !== "pendingForever") {
      return { polls, slowDowns, end: step };
    }
  }
};

// ---- the script service

/** One request the script service was handed, and the Clock's time then, in milliseconds (from the run's start, in a `Run`). */
export interface Sent {
  readonly request: GitHub.DeviceFlowRequest;
  readonly at: number;
}

/** What one run of the flow did: how it ended, what was sent, and each item given with how many requests had gone out by then. */
export interface Run {
  /** The Clock's time when the run began, in milliseconds: `TestClock` keeps its time from one run to the next. */
  readonly start: number;
  readonly exit: Exit.Exit<void, Failure>;
  /** When the flow ended, in milliseconds from the run's start: none when it was still running an hour in. */
  readonly end: number | undefined;
  readonly sent: ReadonlyArray<Sent>;
  readonly items: ReadonlyArray<{
    readonly item: Login.ShowCode | Login.LoggedIn;
    readonly sentBefore: number;
  }>;
  readonly rest: number;
}

/**
 * A `GitHub` service made by hand whose `sendDeviceFlow` answers the code request with `code` and poll k with `poll(k)`, keeps
 * each request with the Clock's time, and reads a rate limit as the live client does, without waiting. Its `send` counts the REST
 * requests, which the flow must never make.
 */
export const scripted = (
  code: GitHub.Reply,
  poll: (index: number) => GitHub.Reply,
  sent: Array<Sent>,
  rest: { count: number },
): Layer.Layer<GitHub.GitHub> =>
  Layer.succeed(GitHub.GitHub, {
    send: () =>
      Effect.sync(() => {
        rest.count++;
      }).pipe(Effect.andThen(Effect.die("the device flow sent a REST request"))),
    poll: Duration.seconds(30),
    sendDeviceFlow: (request) =>
      Effect.gen(function* () {
        const at = yield* Clock.currentTimeMillis;
        const index = sent.length;

        sent.push({ request, at });

        return yield* limit.pass(routeOf(request), index === 0 ? code : poll(index - 1));
      }),
  });

/** Runs `flow` to its end on `TestClock` under `layer`: each item is kept with how many requests had gone out when it was given. */
export const runUnder = (
  flow: Stream.Stream<Login.ShowCode | Login.LoggedIn, Failure, GitHub.GitHub>,
  layer: Layer.Layer<GitHub.GitHub>,
  sent: ReadonlyArray<Sent>,
  rest: { readonly count: number },
): Effect.Effect<Run> =>
  Effect.gen(function* () {
    const items: Array<{
      readonly item: Login.ShowCode | Login.LoggedIn;
      readonly sentBefore: number;
    }> = [];
    const start = yield* Clock.currentTimeMillis;
    const fiber = yield* Stream.runForEach(flow, (item) =>
      Effect.sync(() => {
        items.push({ item, sentBefore: sent.length });
      }),
    ).pipe(
      Effect.provide(layer),
      Effect.exit,
      Effect.flatMap((exit) =>
        Effect.map(Clock.currentTimeMillis, (end) => ({ exit, end: end - start })),
      ),
      Effect.forkChild,
    );

    // Longer than any code lives (900 seconds), so every script reaches its end.
    yield* TestClock.adjust(Duration.hours(1));

    // A flow still running then never ends on its own: stop it, and say so in place of its exit.
    const { exit, end } =
      fiber.pollUnsafe() === undefined
        ? yield* Fiber.interrupt(fiber).pipe(
            Effect.as({
              exit: Exit.die("the flow was still running an hour after it began"),
              end: undefined,
            }),
          )
        : yield* Fiber.join(fiber);

    return {
      start,
      exit,
      end,
      sent: sent.map((each) => ({ ...each, at: each.at - start })),
      items,
      rest: rest.count,
    };
  });

/** Runs the flow for `options` on a script: the code answer, then `steps`, then `end` for every later poll. */
export const runScript = (
  given: { readonly clientId: string; readonly scope?: string },
  secrets: Secrets,
  times: CodeTimes,
  steps: ReadonlyArray<Step>,
  end: End,
): Effect.Effect<Run> => {
  const sent: Array<Sent> = [];
  const rest = { count: 0 };
  const layer = scripted(
    codeAnswer(secrets, times),
    (index) => pollReply(secrets, index < steps.length ? (steps[index] ?? end) : end),
    sent,
    rest,
  );

  return runUnder(Login.deviceFlow(given), layer, sent, rest);
};

/** (j) Code answers that read as JSON but fail a later check, and a good answer under a status the flow does not read,
 * each made from a draw's secrets. */
export const badCodes = (
  secrets: Secrets,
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
    // A status the flow does not read, carrying an answer it would: only the status check refuses it.
    { name: "j: a 302 carrying a good code answer", reply: json(good, 302) },
    { name: "j: a 304 carrying a good code answer", reply: json(good, 304) },
    { name: "j: a 1xx-range status carrying a good code answer", reply: json(good, 101) },
  ];
};

/** (g) Token answers whose access token reads but another field does not, the other half-built answers, and a good answer
 * under a status the flow does not read. */
export const badTokens = (
  secrets: Secrets,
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
    // A status the flow does not read, carrying a token it would: only the status check refuses it.
    { name: "g: a 302 carrying a good token answer", reply: json(full, 302) },
    { name: "g: a 1xx-range status carrying a good token answer", reply: json(full, 101) },
  ];
};

// ---- (l): a rate limit near the code's expiry

/** (l) A draw for a 429 near the code's expiry: some pendings at a whole-second interval, then a 429 with no headers. */
export const nearExpiry = Arbitrary.all({
  marker: word,
  host,
  options,
  pendings: between(0, 3),
  interval: between(1, 10),
  // How far past the limited poll the code runs out: 61 seconds at most, so the 429's wait ends at or past it.
  straddle: between(1, 61),
  // How far past the limited poll the code runs out: past the 429's wait.
  inside: between(62, 300),
});

/** How long a 429 with no headers is waited out, in seconds: GitHub's one minute, plus the one second margin. */
const LIMIT_WAIT = 61;

/** A 429 with no rate limit headers, as the reviewer's case sent it. */
const LIMITED: GitHub.Reply = json({ message: "API rate limit exceeded." }, 429);

/** One case of (l): its code times, the answer to request k, and what the flow must do. */
interface ExpiryCase {
  readonly name: string;
  readonly times: { readonly expiresIn: number; readonly interval: number };
  readonly answer: (index: number) => GitHub.Reply;
  /** How many requests go, the code request counted, rate-limit resends included. */
  readonly requests: number;
  readonly ends: "Expired" | "LoggedIn";
  /** When the flow ends, in milliseconds from its start. */
  readonly endsAt: number;
}

/**
 * The two cases of a draw of (l). In the first, the 429's wait ends at or past the code's expiry (on it, when `straddle` is 61):
 * no request goes again, and the flow ends Expired at the expiry. In the second, the wait ends inside it: the request goes again
 * once the wait is over and gets a token.
 */
export const expiryCases = (
  drawn: typeof nearExpiry extends Arbitrary.Arbitrary<infer A> ? A : never,
): ReadonlyArray<ExpiryCase> => {
  const secrets = secretsOf(drawn.marker, drawn.host);
  // When the poll that meets the 429 goes, in seconds from the start.
  const limited = (drawn.pendings + 1) * drawn.interval;
  const script =
    (expiresIn: number, after: GitHub.Reply) =>
    (index: number): GitHub.Reply =>
      index === 0
        ? codeAnswer(secrets, { expiresIn, interval: drawn.interval })
        : index <= drawn.pendings
          ? pollReply(secrets, { kind: "pending" })
          : index === drawn.pendings + 1
            ? LIMITED
            : after;
  const straddling = limited + drawn.straddle;
  const inside = limited + drawn.inside;

  return [
    {
      name: "l: the 429's wait ends at or past the expiry",
      times: { expiresIn: straddling, interval: drawn.interval },
      answer: script(straddling, LIMITED),
      requests: drawn.pendings + 2,
      ends: "Expired",
      endsAt: straddling * 1000,
    },
    {
      name: "l: the 429's wait ends inside the expiry",
      times: { expiresIn: inside, interval: drawn.interval },
      answer: script(inside, pollReply(secrets, { kind: "lasting" })),
      requests: drawn.pendings + 3,
      ends: "LoggedIn",
      endsAt: (limited + LIMIT_WAIT) * 1000,
    },
  ];
};

// ---- (m) and (n): GitHub's own words, each field holding the marker

/** A refusal in GitHub's own words, and the fields the caller's `ClientError` must hold of them, by name. */
interface Worded {
  readonly name: string;
  readonly reply: GitHub.Reply;
  readonly reason: {
    readonly _tag: "ClientError";
    readonly status: number;
    readonly message?: string;
    readonly documentationUrl?: string;
    readonly errors: string | ReadonlyArray<{ readonly [key: string]: string }>;
  };
}

/**
 * (m) An OAuth refusal at 200 and at 400: each code the flow does not handle, with the marker in its description and its address,
 * and a code that itself holds the marker. (n) A 4xx in GitHub's REST words, with the marker in its message, its address and its
 * errors, which GitHub sends as a list of objects or as a text.
 */
export const wordedOf = (marker: string, status4xx: number): ReadonlyArray<Worded> => {
  const message = `GitHub says ${marker} is not allowed.`;
  const documentationUrl = `https://docs.github.com/${marker}`;

  return [
    ...[200, 400].flatMap((status): ReadonlyArray<Worded> => [
      ...OTHER_CODES.map((code): Worded => ({
        name: `m: ${code} at ${status}, its description and address holding the marker`,
        reply: json(
          { error: code, error_description: message, error_uri: documentationUrl },
          status,
        ),
        reason: { _tag: "ClientError", status, message, documentationUrl, errors: code },
      })),
      {
        name: `m: a code at ${status} that holds the marker`,
        reply: json({ error: `odd ${marker}` }, status),
        reason: { _tag: "ClientError", status, errors: `odd ${marker}` },
      },
    ]),
    ...[
      { form: "a list of objects", errors: [{ resource: "App", message: `no ${marker}` }] },
      { form: "a text", errors: `no ${marker}` },
    ].map(({ form, errors }): Worded => ({
      name: `n: a ${status4xx} in REST words, its errors ${form}`,
      reply: json({ message, documentation_url: documentationUrl, errors }, status4xx),
      reason: { _tag: "ClientError", status: status4xx, message, documentationUrl, errors },
    })),
  ];
};

// ---- reading a run

/** The failure a run ended with, when it failed with one. */
export const failureOf = (run: Run): Failure | undefined =>
  Exit.isFailure(run.exit)
    ? Option.getOrUndefined(Cause.findErrorOption(run.exit.cause))
    : undefined;

/** The token requests of a run, each with its time in whole seconds. */
export const pollTimes = (run: Run): ReadonlyArray<number> =>
  run.sent.filter((each) => each.request._tag === "AskToken").map((each) => each.at / 1000);

/** Whether a value is a `GitHubError`. */
export const isGitHubError = (value: unknown): value is GitHub.GitHubError =>
  Predicate.isTagged(value, "GitHubError");

/** The device code a token request carried, as plain text. */
export const deviceCodeOf = (request: GitHub.DeviceFlowRequest): string | undefined =>
  request._tag === "AskToken" ? Redacted.value(request.deviceCode) : undefined;
