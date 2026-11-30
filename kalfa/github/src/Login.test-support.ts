// What the laws of the App and installation logins share: the throwaway keys, the JWT check, the fake GitHub that answers
// `GET /app` and the token route as GitHub does, the recorder of what the fake was sent, and the generators. Every key here is
// made when the file loads and never stored: none is a real key. Each law applies, to each value it draws, one made from it
// for every class the plan names, so every case a law must reach is in every run.
import { createVerify, generateKeyPairSync } from "node:crypto";
import {
  Arbitrary,
  Array as Arr,
  Effect,
  Logger,
  Option,
  Redacted,
  References,
  Schema,
  Tracer,
  type Exit,
} from "effect";
import { between, word } from "./GitHub.test-support.ts";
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
export const badKeys = (marker: string): ReadonlyArray<{ readonly name: string; readonly key: string }> => [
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

const Claims = Schema.Struct({ iat: Schema.Int, exp: Schema.Int, iss: Schema.Union([Schema.Int, Schema.String]) });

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
        Schema.decodeUnknownOption(Schema.fromJsonString(schema))(Buffer.from(text, "base64url").toString("utf8")),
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
export const GetRepo = GitHub.route("GET /repos/{owner}/{repo}", { success: Schema.Struct({ id: Schema.Int }) });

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

// ---- the fake GitHub

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" } as const;

const json = (value: unknown, status: number): GitHub.Reply => ({
  status,
  headers: JSON_HEADERS,
  body: JSON.stringify(value),
});

/** What GitHub answers a JWT it does not take: 401, with its own words. */
const unauthorized = json(
  { message: "A JSON web token could not be decoded", documentation_url: "https://docs.github.com/rest" },
  401,
);

/** The installation token the fake gives on its `index`th ask. Each is new, and `token68` text. */
export const issuedToken = (appId: number, index: number): string => `ghs_${appId.toString(36)}x${index}zz`;

/** The token route's 201 as GitHub sends it, with the fake's `index`th token. */
export const tokenOk = (appId: number, index: number): GitHub.Reply =>
  json(
    {
      token: issuedToken(appId, index),
      expires_at: "2026-12-01T00:00:00Z",
      permissions: { metadata: "read" },
      repository_selection: "all",
    },
    201,
  );

/** What the fake knows: the App's id and public half, and, when given, how it answers the check instead of GitHub's way. */
interface FakeOptions {
  readonly appId: number;
  readonly publicPem: string;
  /** The token route's reply for its `index`th ask, once the JWT passed; by default a 201 with a new token. */
  readonly tokenReply?: (index: number) => GitHub.Reply;
  /** `GET /app`'s reply, once the JWT passed; by default a 200 with the App. */
  readonly appReply?: () => GitHub.Reply;
  /** When it says so, the token route's `index`th request gets no answer at all, as the live wire fails then. */
  readonly tokenUnanswered?: (index: number) => boolean;
}

/** The fake, and what it was sent, in order. */
interface Fake {
  readonly wire: Wire;
  readonly seen: ReadonlyArray<Sent>;
}

/**
 * A fake GitHub over `GitHubTest.layer`: `GET /app` and the token route take only a JWT that verifies with the App's public half
 * and names its id, and answer 401 to any other, as GitHub does; a login route, the installation route and zen answer as
 * GitHub would. Every request it is handed is recorded.
 */
const fake = (options: FakeOptions): Effect.Effect<Fake> =>
  Effect.gen(function* () {
    const seen: Array<Sent> = [];
    let asks = 0;
    let tokenRequests = 0;

    const jwtPasses = (request: GitHub.Request): boolean => {
      const jwt =
        request.auth._tag === "Token" ? readJwt(Redacted.value(request.auth.token), options.publicPem) : undefined;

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
      { route: GetRepo.route, reply: () => json({ id: 1296269, full_name: "o/r" }, 200) },
      { route: FindInstallation.route, reply: () => json({ id: 1 }, 200) },
      { route: Zen.route, reply: () => ({ status: 200, headers: {}, body: "Keep it logically awesome." }) },
    ];

    const service = yield* Effect.provide(GitHub.GitHub, GitHubTest.layer(answers));

    return {
      seen,
      wire: {
        poll: service.poll,
        send: (request) =>
          Effect.suspend(() => {
            seen.push(request);

            if (request.route === TOKEN_ROUTE) {
              const index = tokenRequests;
              tokenRequests += 1;

              if (options.tokenUnanswered?.(index) === true) {
                return Effect.fail(
                  new GitHub.GitHubError({
                    operation: request.route,
                    reason: new GitHub.Unavailable({ mayHaveApplied: true, cause: new Error("connection reset") }),
                  }),
                );
              }
            }

            return service.send(request);
          }),
      },
    };
  });

// ---- one run

/** What one run did: how it ended, what the fake was sent, every span it made and every log line it wrote. */
export interface Run<A, E> {
  readonly exit: Exit.Exit<A, E>;
  readonly seen: ReadonlyArray<Sent>;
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
    const spans: Array<Tracer.Span> = [];
    const logs: Array<string> = [];
    const delegate = yield* Tracer.Tracer;

    const tracer = Tracer.make({
      span(spanOptions) {
        const span = delegate.span(spanOptions);
        spans.push(span);

        return span;
      },
    });

    const logger = Logger.map(Logger.formatStructured, (entry) => {
      logs.push(JSON.stringify(entry));
    });

    const exit = yield* logIn(login, made.wire).pipe(
      Effect.flatMap((service) => Effect.provideService(program, GitHub.GitHub, service)),
      Effect.withTracer(tracer),
      Effect.provide(Logger.layer([logger])),
      Effect.provideService(References.MinimumLogLevel, "All"),
      Effect.exit,
    );

    return { exit, seen: [...made.seen], spans, logs };
  });

// ---- the generators

/** (a) and (b): App ids and installation ids, each drawn on its own. */
const id = between(1, 10_000_000);

/** Each permission `Permissions` names, with every level it takes there: read from the Schema itself, so none is written twice. */
const LEVELS: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = Object.keys(Login.Permissions.fields).map(
  (name) =>
    [name, ["read", "write", "admin"].filter((level) => Schema.is(Login.Permissions)({ [name]: level }))] as const,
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
 * `token` missing, and one with `expires_at` missing and `marker` in `token`. Each says the reason's tag and status it must give.
 */
export const refusals = (
  marker: string,
): ReadonlyArray<{
  readonly name: string;
  readonly reply: GitHub.Reply;
  readonly reason: "ClientError" | "ServerError" | "Undecodable";
  readonly status?: number;
  readonly tokenOnly?: true;
}> => [
  ...[401, 403, 404, 422].map((status) => ({
    name: `r: ${status}`,
    reply: json({ message: `refused ${marker}` }, status),
    reason: "ClientError" as const,
    status,
  })),
  ...[500, 502].map((status) => ({
    name: `r: ${status}`,
    reply: json({ message: "Server Error" }, status),
    reason: "ServerError" as const,
    status,
  })),
  {
    name: "r: a 201 with no token",
    reply: json({ expires_at: "2026-12-01T00:00:00Z" }, 201),
    reason: "Undecodable",
    tokenOnly: true,
  },
  {
    name: "r: a 201 with no expires_at",
    reply: json({ token: `ghs_${marker}` }, 201),
    reason: "Undecodable",
    tokenOnly: true,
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
