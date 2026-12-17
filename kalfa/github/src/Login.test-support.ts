// What the laws of the App and installation logins share: the throwaway keys, the JWT check, the fake GitHub that answers
// `GET /app` and the token route as GitHub does, GitHub's clock and how long it takes to answer, the recorder of what the fake
// was sent and when, the two clocks the laws move, auth-app's retry loop as a model, and the generators. Every key here is
// made when the file loads and never stored: none is a real key. Each law applies, to each value it draws, one made from it
// for every class the plan names, so every case a law must reach is in every run.
import { createVerify, generateKeyPairSync } from "node:crypto";

import {
  Arbitrary,
  Array as Arr,
  Cause,
  Clock,
  DateTime,
  type Duration,
  Effect,
  Exit,
  Option,
  Predicate,
  Queue,
  Redacted,
  Schema,
  Tracer,
} from "effect";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

import {
  between,
  reachable,
  recordedRun,
  spanText,
  tokenForms,
  word,
} from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { logIn, type Sent, type Wire } from "./internal/login.ts";
import * as Login from "./Login.ts";
import * as GitHubTest from "./TestGitHub.ts";

// ---- the keys

/** A throwaway RSA key pair: the private half as PKCS#8 PEM text, which the App holds, and the public half the fake checks with. */
interface Pair {
  readonly privatePem: string;
  readonly publicPem: string;
}

const rsaPair = (): Pair => {
  const made = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

  return { privatePem: made.privateKey, publicPem: made.publicKey };
};

/** (k) Three throwaway key pairs, made once when the file loads: keygen is slow, so a draw picks one. */
const KEYS: ReadonlyArray<Pair> = [rsaPair(), rsaPair(), rsaPair()];

/** A key of the pool, by a drawn index. */
export const keyAt = (index: number): Pair => Arr.getUnsafe(KEYS, index % KEYS.length);

/** (o) The key of the next pair in the pool: a good PKCS#8 RSA key that is not the App's. */
export const otherKey = (index: number): Pair => keyAt(index + 1);

/** An EC P-256 key as PKCS#8 PEM text: well formed, and no key RS256 signs with. */
const EC_KEY = generateKeyPairSync("ec", {
  namedCurve: "P-256",
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
}).privateKey;

/** A marker that a header and a PEM body can both hold: letters and digits only, never empty. */
export const markerOf = (drawn: string, length: number): string =>
  `zq${length.toString(36)}${drawn.replace(/[^A-Za-z0-9]/gu, "")}`;

/** (w) Keys that cannot sign, each class every run; `marker` is in each that can hold one, so a text that shows it is seen. */
export const badKeys = (
  marker: string,
): ReadonlyArray<{ readonly name: string; readonly key: string }> => [
  {
    name: "w: an OpenSSH key",
    key: `-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA${marker}\n-----END OPENSSH PRIVATE KEY-----\n`,
  },
  {
    name: "w: a PKCS#8 PEM whose body is broken",
    key: `-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC${marker}!!\n-----END PRIVATE KEY-----\n`,
  },
  { name: "w: plain text", key: `not a key ${marker}` },
  { name: "w: the empty text", key: "" },
  { name: "w: the lone PKCS#1 header line", key: "-----BEGIN RSA PRIVATE KEY-----" },
  { name: "w: an EC P-256 PKCS#8 key", key: EC_KEY },
];

// ---- the JWT

const Header = Schema.Struct({ alg: Schema.String, typ: Schema.String });

const Claims = Schema.Struct({
  iat: Schema.Int,
  exp: Schema.Int,
  iss: Schema.Union([Schema.Int, Schema.String]),
});

/** A JWT read: its header and claims, and whether its signature verifies with `publicPem`. Anything else reads as `undefined`. */
interface Jwt {
  readonly header: typeof Header.Type;
  readonly claims: typeof Claims.Type;
  readonly verified: boolean;
}

const part = <A>(schema: Schema.Codec<A>, text: string | undefined): A | undefined =>
  text === undefined
    ? undefined
    : Option.getOrUndefined(
        Schema.decodeUnknownOption(Schema.fromJsonString(schema))(
          Buffer.from(text, "base64url").toString("utf8"),
        ),
      );

/** Reads a JWT and checks its RS256 signature with the public half of a pair. */
export const readJwt = (jwt: string, publicPem: string): Jwt | undefined => {
  const [head, body, signature, ...rest] = jwt.split(".");
  const header = part(Header, head);
  const claims = part(Claims, body);

  if (header === undefined || claims === undefined || signature === undefined || rest.length > 0) {
    return undefined;
  }

  const verified = createVerify("RSA-SHA256")
    .update(`${head}.${body}`)
    .verify(publicPem, Buffer.from(signature, "base64url"));

  return { header, claims, verified };
};

/** The text a request was sent with, or `undefined` when it went with nobody. */
export const tokenOf = (request: Sent | undefined): string | undefined =>
  request?.auth._tag === "Token" ? Redacted.value(request.auth.token) : undefined;

// ---- the routes the laws call

/** A `login` route: the repository. */
export const GetRepo = GitHub.route("GET /repos/{owner}/{repo}", {
  success: Schema.Struct({ id: Schema.Int }),
});

/** An `auth: "app"` route: the installation of a repository, which only the App may ask. */
export const FindInstallation = GitHub.route("GET /repos/{owner}/{repo}/installation", {
  auth: "app",
  success: Schema.Struct({ id: Schema.Int }),
});

/** An `auth: "none"` route: GitHub's zen, in text. */
export const Zen = GitHub.route("GET /zen", { body: "text", auth: "none", success: Schema.String });

export const REPO = { owner: "o", repo: "r" } as const;

/** The token route's text, and `GET /app`'s: what the check of each login sends. */
export const TOKEN_ROUTE = "POST /app/installations/{installation_id}/access_tokens";

export const APP_ROUTE = "GET /app";

/** The revoke's route text: what ends an installation token, sent with that token. */
export const REVOKE_ROUTE = "DELETE /installation/token";

// ---- the fake GitHub

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" } as const;

export const json = (value: unknown, status: number): GitHub.Reply => ({
  status,
  headers: JSON_HEADERS,
  body: JSON.stringify(value),
});

/** What GitHub answers a JWT it does not take: 401, with its own words. */
const unauthorized = json(
  {
    message: "A JSON web token could not be decoded",
    documentation_url: "https://docs.github.com/rest",
  },
  401,
);

/**
 * GitHub's words for a JWT whose time it does not take (auth-app 8.3.1 `hook.js` lines 7-15): `iat` after GitHub's now, in
 * either of its two texts, and `exp` at or before it.
 */
export const SKEW_TEXTS = {
  iat: "'Issued at' claim ('iat') must be an Integer representing the time that the assertion was issued",
  "exp-far": "'Expiration time' claim ('exp') is too far in the future",
  exp: "'Expiration time' claim ('exp') must be a numeric value representing the future time at which the assertion expires",
} as const;

/** A 401 with GitHub's `message`, as GitHub sends a refusal. */
export const refusedWith = (message: string, status = 401): GitHub.Reply =>
  json({ message, documentation_url: "https://docs.github.com/rest" }, status);

/** The installation token the fake gives on its `index`th ask. Each is new, and `token68` text. */
export const issuedToken = (appId: number, index: number): string =>
  `ghs_${appId.toString(36)}x${index}zz`;

/** The token route's answer as GitHub writes it, holding `token`. */
export const tokenBody = (token: string): Readonly<Record<string, unknown>> => ({
  token,
  expires_at: "2026-12-01T00:00:00Z",
  permissions: { metadata: "read" },
  repository_selection: "all",
});

/** The token route's 201 as GitHub sends it, with the fake's `index`th token. */
export const tokenOk = (appId: number, index: number): GitHub.Reply =>
  json(tokenBody(issuedToken(appId, index)), 201);

/** A token answer with one key left out. */
const leftOut = (sent: Readonly<Record<string, unknown>>, key: string): object =>
  Object.fromEntries(Object.entries(sent).filter(([each]) => each !== key));

/** GitHub's 201 with a changed answer: JSON of any shape. */
export const changed = (value: object): GitHub.Reply => json(value, 201);

/** One change to a token answer, by its label. */
type Change = readonly [label: string, change: (sent: Readonly<Record<string, unknown>>) => object];

/** (ud1) to (ud8): one detail of the answer that does not read, while its token does. */
export const unreadDetails: ReadonlyArray<Change> = [
  ["(ud1) expires_at soon", (sent) => ({ ...sent, expires_at: "soon" })],
  ["(ud2) expires_at empty", (sent) => ({ ...sent, expires_at: "" })],
  ["(ud3) expires_at absent", (sent) => leftOut(sent, "expires_at")],
  ["(ud4) expires_at a number", (sent) => ({ ...sent, expires_at: 5 })],
  ["(ud5) repository_selection some", (sent) => ({ ...sent, repository_selection: "some" })],
  ["(ud6) repositories a text", (sent) => ({ ...sent, repositories: "o/x" })],
  [
    "(ud7) a repository whose id is text",
    (sent) => ({ ...sent, repositories: [{ id: "1", name: "x", full_name: "o/x" }] }),
  ],
  ["(ud8) single_file a number", (sent) => ({ ...sent, single_file: 7 })],
];

/** (ut1) to (ut4): a token that is not text. */
export const textless: ReadonlyArray<Change> = [
  ["(ut1) token absent", (sent) => leftOut(sent, "token")],
  ["(ut2) token a number", (sent) => ({ ...sent, token: 7 })],
  ["(ut3) token null", (sent) => ({ ...sent, token: null })],
  [
    "(ut4) token an object holding the token",
    (sent) => ({ ...sent, token: { held: sent["token"] } }),
  ],
];

/** What the fake knows: the App's id and public half, and, when given, how it answers the check instead of GitHub's way. */
export interface FakeOptions {
  readonly appId: number;
  readonly publicPem: string;
  /** The token route's reply for its `index`th ask, once the JWT passed; by default a 201 with a new token. */
  readonly tokenReply?: (index: number) => GitHub.Reply;
  /** `GET /app`'s reply, once the JWT passed; by default a 200 with the App. */
  readonly appReply?: () => GitHub.Reply;
  /** When it says so, the `index`th request for `route` gets no answer at all, as the live wire fails then. */
  readonly unanswered?: (route: string, index: number) => boolean;
  /**
   * GitHub's clock, as whole seconds from ours, for the `index`th request for `route`. When given, any request with a JWT has
   * its time judged against it, as GitHub does: `iat` after GitHub's now is refused with the text `says` picks, and `exp` at
   * or before it with the "numeric value" text. By default GitHub's clock is ours, and no JWT's time is judged.
   */
  readonly github?: {
    readonly offset: (route: string, index: number) => number;
    readonly says: "iat" | "exp-far";
  };
  /** The `date` header every reply carries: GitHub's now in IMF-fixdate by default, none, or a text that is no date. */
  readonly date?: "readable" | "absent" | "unreadable";
  /** The reply to the `index`th request for `route`, in place of the fake's own, when it gives one. */
  readonly routeReply?: (route: string, index: number) => GitHub.Reply | undefined;
  /** How long the reply to a request for `route` takes, slept on Effect's `Clock`; by default none. */
  readonly delay?: (route: string) => Duration.Input | undefined;
  /** Offered each request's route as it is handed to the fake, so a law knows a send happened before it moves the clock. */
  readonly sent?: Queue.Queue<string>;
}

/** The fake, and what it was sent, in order, with the `Clock` time each was sent at. */
interface Fake {
  readonly wire: Wire;
  readonly seen: ReadonlyArray<Sent>;
  readonly at: ReadonlyArray<number>;
}

/** GitHub's answer to a JWT whose time is outside what it takes at its own now, in whole seconds; `undefined` when it takes it. */
const judged = (jwt: Jwt, now: number, says: "iat" | "exp-far"): GitHub.Reply | undefined =>
  jwt.claims.iat > now
    ? refusedWith(SKEW_TEXTS[says])
    : jwt.claims.exp <= now
      ? refusedWith(SKEW_TEXTS.exp)
      : undefined;

/**
 * A fake GitHub over `GitHubTest.layer`: `GET /app` and the token route take only a JWT that verifies with the App's public half
 * and names its id, and answer 401 to any other, as GitHub does; a login route, the installation route and zen answer as
 * GitHub would. With `github` given, any JWT outside GitHub's clock is refused first. Every request it is handed is recorded,
 * with the time it was sent at, and every reply carries GitHub's `date`.
 */
const fake = (options: FakeOptions): Effect.Effect<Fake> =>
  Effect.gen(function* () {
    const seen: Array<Sent> = [];
    const at: Array<number> = [];
    const counts = new Map<string, number>();
    let asks = 0;

    const jwtOf = (request: GitHub.Request): Jwt | undefined =>
      request.auth._tag === "Token"
        ? readJwt(Redacted.value(request.auth.token), options.publicPem)
        : undefined;

    const jwtPasses = (request: GitHub.Request): boolean => {
      const jwt = jwtOf(request);

      return jwt !== undefined && jwt.verified && String(jwt.claims.iss) === String(options.appId);
    };

    const answers: ReadonlyArray<GitHubTest.Answer> = [
      {
        route: APP_ROUTE,
        reply: (request) =>
          jwtPasses(request)
            ? (options.appReply?.() ?? json({ id: options.appId, slug: "an-app" }, 200))
            : unauthorized,
      },
      {
        route: TOKEN_ROUTE,
        reply: (request) => {
          if (!jwtPasses(request)) {
            return unauthorized;
          }

          const index = asks;
          asks += 1;

          return options.tokenReply?.(index) ?? tokenOk(options.appId, index);
        },
      },
      // GitHub ends the token the revoke is sent with: 204, no body.
      { route: REVOKE_ROUTE, reply: () => ({ status: 204, headers: {}, body: "" }) },
      { route: GetRepo.route, reply: () => json({ id: 1296269, full_name: "o/r" }, 200) },
      { route: FindInstallation.route, reply: () => json({ id: 1 }, 200) },
      {
        route: Zen.route,
        reply: () => ({ status: 200, headers: {}, body: "Keep it logically awesome." }),
      },
    ];

    const service = yield* Effect.provide(GitHub.GitHub, GitHubTest.layer(answers));

    return {
      seen,
      at,
      wire: {
        poll: service.poll,
        send: (request) =>
          Effect.gen(function* () {
            const sentAt = yield* Clock.currentTimeMillis;
            const index = counts.get(request.route) ?? 0;
            const offset = options.github?.offset(request.route, index) ?? 0;

            counts.set(request.route, index + 1);
            seen.push(request);
            at.push(sentAt);

            if (options.sent !== undefined) {
              yield* Queue.offer(options.sent, request.route);
            }

            if (options.unanswered?.(request.route, index) === true) {
              return yield* new GitHub.GitHubError({
                operation: request.route,
                reason: new GitHub.Unavailable({
                  mayHaveApplied: true,
                  cause: new Error("connection reset"),
                }),
              });
            }

            const jwt = jwtOf(request);
            const githubNow = Math.floor(sentAt / 1000) + offset;
            const reply =
              (options.github === undefined || jwt === undefined
                ? undefined
                : judged(jwt, githubNow, options.github.says)) ??
              options.routeReply?.(request.route, index) ??
              (yield* service.send(request));

            const delay = options.delay?.(request.route);

            if (delay !== undefined) {
              yield* Effect.sleep(delay);
            }

            // GitHub's now when it replies, in IMF-fixdate, as its `date` header is written.
            const repliedAt = DateTime.makeUnsafe(
              (Math.floor((yield* Clock.currentTimeMillis) / 1000) + offset) * 1000,
            );
            const date =
              options.date === "absent"
                ? {}
                : {
                    date:
                      options.date === "unreadable"
                        ? "not a date"
                        : DateTime.toDateUtc(repliedAt).toUTCString(),
                  };

            return { ...reply, headers: { ...reply.headers, ...date } };
          }),
      },
    };
  });

// ---- one run

/** What one run did: how it ended, what the fake was sent and at what `Clock` time, every span it made and every log line it wrote. */
export interface Run<A, E> {
  readonly exit: Exit.Exit<A, E>;
  readonly seen: ReadonlyArray<Sent>;
  readonly at: ReadonlyArray<number>;
  readonly spans: ReadonlyArray<Tracer.Span>;
  readonly logs: ReadonlyArray<string>;
}

/**
 * Logs in as `login` over a new fake, then runs `program` on the logged-in service, under a recording tracer and a recording
 * logger at every level. A login that fails ends the run before `program`.
 */
export const observe = <A, E>(
  login: Login.Login,
  options: FakeOptions,
  program: Effect.Effect<A, E, GitHub.GitHub>,
): Effect.Effect<Run<A, E | GitHub.GitHubError | GitHub.RateLimited>> =>
  Effect.gen(function* () {
    const made = yield* fake(options);
    const { exit, spans, logs } = yield* recordedRun(
      logIn(login, made.wire).pipe(
        Effect.flatMap((service) => Effect.provideService(program, GitHub.GitHub, service)),
      ),
    );

    return { exit, seen: [...made.seen], at: [...made.at], spans, logs };
  });

// ---- the two clocks

/** The time every law of time logs in at: 2026-11-30 09:00:00 UTC, a whole second. */
export const START = Date.UTC(2026, 10, 30, 9, 0, 0);

export const MINUTE = 60_000;

/**
 * Runs `effect` with `Date` faked for auth-app and `TestClock` for Effect, both at `START`, so auth-app's `createdAt` and its
 * signing agree with `Clock` at the login. `moveTo` and `clockTo` move each on its own.
 */
export const atStart = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(START);
    }).pipe(Effect.andThen(TestClock.setTime(START))),
    () => effect,
    () => Effect.sync(() => vi.useRealTimers()),
  );

/** Moves auth-app's `Date` to `moved` after `START`, and leaves `Clock` where it is. */
export const moveTo = (moved: number) => Effect.sync(() => vi.setSystemTime(START + moved));

/** Moves Effect's `Clock` to `moved` after `START`, and leaves `Date` where it is. */
export const clockTo = (moved: number) => TestClock.setTime(START + moved);

/** Both clocks to `moved` after `START`. */
export const bothTo = (moved: number) => moveTo(moved).pipe(Effect.andThen(clockTo(moved)));

/** Takes from `sent` until `route` has been sent `count` times. */
export const untilSent = (sent: Queue.Queue<string>, route: string, count = 1) =>
  Effect.gen(function* () {
    let found = 0;

    while (found < count) {
      if ((yield* Queue.take(sent)) === route) {
        found += 1;
      }
    }
  });

// ---- auth-app's loop, as a model

/** auth-app 8.3.1 `hook.js` line 6: a token younger than this may get a stray 401. */
const FIVE_SECONDS = 5000;

/**
 * The times auth-app's `sendRequestWithRetries` (`hook.js` lines 70-94) sends at, in ms after the token's `createdAt`: the
 * first try at `first`, each reply after `delay` ms, and the first `answers` replies 401. A try is followed by another only when
 * it got 401 and started under 5,000 ms after `createdAt`, and try `k + 1` waits `k` seconds after try `k`'s reply.
 */
export const replicationTimes = (
  first: number,
  delay: number,
  answers: number,
): ReadonlyArray<number> => {
  const times: Array<number> = [];
  let start = first;

  for (;;) {
    times.push(start);

    const unauthorized = times.length <= answers;

    if (!unauthorized || start >= FIVE_SECONDS) {
      return times;
    }

    start += delay + times.length * 1000;
  }
};

// ---- the generators

/** (a) and (b): App ids and installation ids, each drawn on its own. */
const id = between(1, 10_000_000);

/** Each permission `Permissions` names, with every level it takes there: read from the Schema itself, so none is written twice. */
const LEVELS: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = Object.keys(
  Login.Permissions.fields,
).map(
  (name) =>
    [
      name,
      ["read", "write", "admin"].filter((level) => Schema.is(Login.Permissions)({ [name]: level })),
    ] as const,
);

/** One permission and one level it takes. */
const permission = Arbitrary.all({ at: between(0, LEVELS.length - 1), level: between(0, 2) }).pipe(
  Arbitrary.map(({ at, level }) => {
    const [name, levels] = Arr.getUnsafe(LEVELS, at);

    return [name, Arr.getUnsafe(levels, level % levels.length)] as const;
  }),
);

/** A set of one to six permissions, each with a level GitHub gives it. */
const permissions = Arbitrary.array(permission, { minLength: 1, maxLength: 6 }).pipe(
  Arbitrary.map((entries) => Object.fromEntries(entries)),
);

/** What the login laws draw: the ids, a key of the pool, a narrowing, and a text for markers. */
export const drawn = Arbitrary.all({
  appId: id,
  installationId: id,
  key: between(0, KEYS.length - 1),
  repositories: Arbitrary.array(word, { minLength: 1, maxLength: 5 }),
  permissions,
  marker: word,
  length: between(0, 100000),
});

type Drawn = typeof drawn extends Arbitrary.Arbitrary<infer A> ? A : never;

/** (n) The four mixes of a narrowing, every run: neither, repositories only, permissions only, both. */
export const narrowings = (
  draw: Drawn,
): ReadonlyArray<{
  readonly name: string;
  readonly repositories?: readonly [string, ...Array<string>];
  readonly permissions?: typeof Login.Permissions.Type;
}> => {
  const [first, ...rest] = draw.repositories;
  const repositories = first === undefined ? undefined : ([first, ...rest] as const);
  const asked = Schema.decodeUnknownSync(Login.Permissions)(draw.permissions);

  return [
    { name: "n: neither" },
    ...(repositories === undefined ? [] : [{ name: "n: repositories only", repositories }]),
    { name: "n: permissions only", permissions: asked },
    ...(repositories === undefined ? [] : [{ name: "n: both", repositories, permissions: asked }]),
  ];
};

/** An installation login of a draw, narrowed as asked. */
export const installation = (
  draw: Drawn,
  key: string,
  narrowing?: {
    readonly repositories?: readonly [string, ...Array<string>];
    readonly permissions?: typeof Login.Permissions.Type;
  },
): Login.Installation =>
  new Login.Installation({
    appId: draw.appId,
    key: Redacted.make(key),
    installationId: draw.installationId,
    ...(narrowing?.repositories === undefined ? {} : { repositories: narrowing.repositories }),
    ...(narrowing?.permissions === undefined ? {} : { permissions: narrowing.permissions }),
  });

/** The App login of a draw. */
export const app = (draw: Drawn, key: string): Login.App =>
  new Login.App({ appId: draw.appId, key: Redacted.make(key) });

/**
 * (r) GitHub's answers at the check: 401, 403, 404 and 422 with a message; 500 and 502; and, for the token route only, a 201 with
 * `token` missing, and one with `expires_at` missing and `marker` in `token`. Each says the reason's tag and status it must give,
 * and what follows the check: the revoke of a token whose answer does not read, and nothing for the rest.
 */
export const refusals = (
  marker: string,
): ReadonlyArray<{
  readonly name: string;
  readonly reply: GitHub.Reply;
  readonly reason: "ClientError" | "ServerError" | "Undecodable";
  readonly status?: number;
  readonly tokenOnly?: true;
  readonly followedBy: ReadonlyArray<string>;
}> => [
  ...[401, 403, 404, 422].map((status) => ({
    name: `r: ${status}`,
    reply: json({ message: `refused ${marker}` }, status),
    reason: "ClientError" as const,
    status,
    followedBy: [],
  })),
  ...[500, 502].map((status) => ({
    name: `r: ${status}`,
    reply: json({ message: "Server Error" }, status),
    reason: "ServerError" as const,
    status,
    followedBy: [],
  })),
  {
    name: "r: a 201 with no token",
    reply: json({ expires_at: "2026-12-01T00:00:00Z" }, 201),
    reason: "Undecodable",
    tokenOnly: true,
    followedBy: [],
  },
  {
    name: "r: a 201 with no expires_at",
    reply: json({ token: `ghs_${marker}` }, 201),
    reason: "Undecodable",
    tokenOnly: true,
    followedBy: [REVOKE_ROUTE],
  },
];

/**
 * The texts a key is written in elsewhere: as it is, and each line of its body, which a message could quote alone. A PEM's
 * header and footer lines are no secret (auth-app's own message names the PKCS#1 header), so a key of only those has no form.
 */
export const keyForms = (key: string): ReadonlyArray<string> => {
  const body = key
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("-----"));

  return body.length === 0 ? [] : [key, ...body.filter((line) => line.length >= 16)];
};

// ---- what a run's failure and texts say

/** A failure's LoginFailed, read through `GitHubError.reason`, with the operation it was named by. */
export const loginFailed = (error: unknown) =>
  Schema.is(GitHub.GitHubError)(error) && Predicate.isTagged(error.reason, "LoginFailed")
    ? { operation: error.operation, reason: error.reason }
    : undefined;

/** Reads the cause of a LoginFailed: its tag, and its status when it has one. */
export const causeOf = (
  failed: GitHub.LoginFailed,
): { readonly tag: string; readonly status: unknown } => ({
  tag: Predicate.hasProperty(failed.cause, "_tag") ? String(failed.cause._tag) : "none",
  status: Predicate.hasProperty(failed.cause, "status") ? failed.cause.status : undefined,
});

/** Every text a run shows: its failure's reachable texts, the cause rendered, each span's text and each log line. */
export const shown = <A, E>(run: Run<A, E>): ReadonlyArray<string> => [
  ...(Exit.isFailure(run.exit)
    ? [
        Cause.pretty(run.exit.cause),
        ...Cause.prettyErrors(run.exit.cause).map(
          (error) => `${String(error)}\n${error.stack ?? ""}`,
        ),
        ...reachable(run.exit.cause),
      ]
    : []),
  ...run.spans.map(spanText),
  ...run.logs,
];

/** The forms of the secrets a run had: the key, each JWT and token it sent, and each token the fake gave. */
export const secretsOf = (
  key: string,
  sent: ReadonlyArray<string | undefined>,
  extra: ReadonlyArray<string>,
) =>
  [
    ...keyForms(key),
    ...[...sent, ...extra].flatMap((each) => (each === undefined ? [] : tokenForms(each))),
  ].filter((each) => each.length >= 8);
