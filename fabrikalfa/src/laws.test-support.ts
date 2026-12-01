// What the grant laws share: throwaway keys, the settings file a draw writes, GitHub's answers, the generators, and the world one ask runs in.
// The world is the real thing everywhere but at its two edges: the settings group starts from a settings file held in memory, the ledger is
// `@kalfa/ledger/memory` (wrapped where a law makes it fail), Secrets reads the real Cloudflare store over a plain env object, and GitHub is
// `GitHubTest.httpClient` with the answers of `github-answers.test-support.ts`, below the real App login. Every key and token here is made when this file loads
// or drawn by a law: none is a real one.
import { createHash, createVerify, generateKeyPairSync } from "node:crypto";
import { SettingGroup } from "@kalfa/config";
import * as GitHubTest from "@kalfa/github/test";
import { type Entry, type Failure, type Refusal, RemoteLedger, Revision, TooBig, Unreachable } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { RelationshipStore } from "@kalfa/permissions";
import { Secrets } from "@kalfa/secrets";
import * as CloudflareStore from "@kalfa/secrets/cloudflare";
import * as SecretsLedger from "@kalfa/secrets/ledger";
import {
  Arbitrary,
  Array as Arr,
  Cause,
  ConfigProvider,
  Deferred,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Logger,
  Option,
  Path,
  Predicate,
  Redacted,
  References,
  Schema,
  Stream,
  Tracer,
} from "effect";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { HttpClient, HttpClientRequest, HttpClientResponse, HttpServerRequest, HttpServerResponse } from "effect/http";
import { type Seen, seenBy } from "./github-answers.test-support.ts";
import * as Grant from "./Grant.ts";
import { Commit } from "./Health.ts";
import { GrantRecord, type GrantRecord as Kept, STREAM } from "./Record.ts";
import * as Relationships from "./Relationships.ts";
import * as Routes from "./Routes.ts";
import * as Settings from "./Settings.ts";

/** A fixed seed makes a red run repeat. */
export const SEED = 2667;

// ---- the keys

/** (k) A throwaway RSA key pair: the private half as PKCS#8 PEM (what the App holds) and as PKCS#1 PEM (what GitHub hands out), and the public half. */
export interface Pair {
  readonly pkcs8: string;
  readonly pkcs1: string;
  readonly publicPem: string;
}

const rsaPair = (): Pair => {
  const made = generateKeyPairSync("rsa", { modulusLength: 2048 });

  return {
    pkcs8: made.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    pkcs1: made.privateKey.export({ type: "pkcs1", format: "pem" }).toString(),
    publicPem: made.publicKey.export({ type: "spki", format: "pem" }).toString(),
  };
};

/** Two pairs, made once when the file loads: keygen is slow, so a draw picks one. */
const KEYS: ReadonlyArray<Pair> = [rsaPair(), rsaPair()];

/** A key of the pool, by a drawn index. */
export const keyAt = (index: number): Pair => Arr.getUnsafe(KEYS, index % KEYS.length);

/** The base64 body of a PEM: the lines between its header and its footer, joined. */
export const pemBody = (pem: string): string =>
  pem
    .split("\n")
    .filter((line) => line !== "" && !line.startsWith("-----"))
    .join("");

/** (k) A key no runtime signs with, made from a good one: its PEM with the body cut short and broken, or its body as plain text. */
export const unsignable = (pkcs8: string, how: "body" | "text"): string => {
  const body = pemBody(pkcs8);

  return how === "body"
    ? `-----BEGIN PRIVATE KEY-----\n${body.slice(0, 200)}!!\n-----END PRIVATE KEY-----\n`
    : `not a key ${body.slice(0, 200)}`;
};

/** Every 16-character window of a text: a secret shows if any of them does. */
export const windows = (text: string): ReadonlyArray<string> =>
  Array.from({ length: Math.max(0, text.length - 15) }, (_, at) => text.slice(at, at + 16));

/** A JWT's claims, and whether its RS256 signature verifies with `publicPem`; none for a text that is no JWT. */
export const readJwt = (
  jwt: string,
  publicPem: string,
): Option.Option<{ readonly iss: unknown; readonly verified: boolean }> => {
  const [head, body, signature, ...rest] = jwt.split(".");

  if (head === undefined || body === undefined || signature === undefined || rest.length > 0) {
    return Option.none();
  }

  const claims = Option.getOrUndefined(
    Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ iss: Schema.Unknown })))(
      Buffer.from(body, "base64url").toString("utf8"),
    ),
  );

  if (claims === undefined) {
    return Option.none();
  }

  const verified = createVerify("RSA-SHA256")
    .update(`${head}.${body}`)
    .verify(publicPem, Buffer.from(signature, "base64url"));

  return Option.some({ iss: claims.iss, verified });
};

/** SHA-256 of a text, as 64 lowercase hex digits. */
export const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

// ---- the settings file

/** Every action, in the glossary's order. */
export const ACTIONS = [
  "read",
  "push",
  "open",
  "close",
  "postCheck",
  "comment",
  "putRefRule",
  "putHostSettings",
] as const;

export type Action = (typeof ACTIONS)[number];

/** The relation each action's permission is built from. */
export const RELATION: { readonly [A in Action]: Settings.Row["relation"] } = {
  read: "reader",
  push: "pusher",
  open: "opener",
  close: "closer",
  postCheck: "checker",
  comment: "commenter",
  putRefRule: "ruler",
  putHostSettings: "setter",
};

/** What each action needs of GitHub, by its own description: a permission and a level, `write` covering `read`. */
const NEEDS: { readonly [A in Action]: ReadonlyArray<readonly [string, 1 | 2]> } = {
  read: [
    ["contents", 1],
    ["pull_requests", 1],
    ["issues", 1],
    ["checks", 1],
    ["statuses", 1],
  ],
  push: [["contents", 2]],
  open: [["pull_requests", 2]],
  close: [["pull_requests", 2]],
  postCheck: [
    ["checks", 2],
    ["statuses", 2],
  ],
  comment: [["issues", 2]],
  putRefRule: [["administration", 2]],
  putHostSettings: [["administration", 2]],
};

/**
 * What GitHub gives for an ask: every action whose needs the asked actions' needs cover. So `open` brings `close`, `putRefRule` brings
 * `putHostSettings`, and writes that cover every read permission bring `read`.
 */
export const givesOf = (asked: ReadonlyArray<Action>): ReadonlyArray<Action> => {
  const held = new Map<string, number>();

  for (const [name, level] of asked.flatMap((action) => NEEDS[action])) {
    held.set(name, Math.max(level, held.get(name) ?? 0));
  }

  return ACTIONS.filter((action) => NEEDS[action].every(([name, level]) => (held.get(name) ?? 0) >= level));
};

/** One asker of a draw: its name, the Worker secret its hash is under, and its token. */
export interface Asker {
  readonly name: string;
  readonly binding: string;
  readonly token: string;
}

/** A relationship row as the settings file writes it. */
export interface Row {
  readonly subject: string;
  readonly relation: string;
  readonly object: string;
}

/** A row: the asker holds the action's relation on the repository. */
export const holds = (asker: string, action: Action, repository: string): Row => ({
  subject: `asker:${asker}`,
  relation: RELATION[action],
  object: `repository:${repository}`,
});

/** The app may fetch its key. */
export const FETCHER: Row = { subject: "app:fabrikalfa", relation: "fetcher", object: "secret:github/app-key" };

/** What a settings file holds. */
export interface SettingsFile {
  readonly appId: number;
  readonly askers: ReadonlyArray<Asker>;
  readonly rows: ReadonlyArray<Row>;
}

/** The Worker secret an asker's hash is under: `ASKER_<NAME>_SHA256`. */
export const bindingOf = (name: string): string => `ASKER_${name.toUpperCase().replaceAll("-", "_")}_SHA256`;

const quoted = (text: string): string => JSON.stringify(text);

/** A settings file's text. `longest-wait` is 0, so a 5xx fails at once. */
export const tomlOf = (
  file: SettingsFile,
  options?: { readonly appId?: string | null; readonly omit?: ReadonlyArray<"askers" | "relationships"> },
): string =>
  [
    "[github-app]",
    ...(options?.appId === null ? [] : [`id = ${options?.appId ?? String(file.appId)}`]),
    "",
    "[github]",
    'longest-wait = "0 seconds"',
    "",
    ...(options?.omit?.includes("askers") === true ? [] : file.askers).flatMap((asker) => [
      "[[askers]]",
      `name = ${quoted(asker.name)}`,
      `token-sha256 = ${quoted(asker.binding)}`,
      "",
    ]),
    ...(options?.omit?.includes("relationships") === true ? [] : file.rows).flatMap((row) => [
      "[[relationships]]",
      `subject = ${quoted(row.subject)}`,
      `relation = ${quoted(row.relation)}`,
      `object = ${quoted(row.object)}`,
      "",
    ]),
    "[secrets.routes]",
    '"github/app-key" = { store = "cloudflare", item = "GITHUB_APP_KEY" }',
    "",
  ].join("\n");

/** Where the settings file is, for a start whose repo folder is `/work`. */
export const FILE = "/work/.fabrikalfa/fabrikalfa.toml";

/** Where the user file is, for a start whose `FABRIKALFA_HOME` is `/people`. */
export const USER_FILE = "/people/fabrikalfa.toml";

/**
 * A file system that holds the settings file and, when given, a user file, with an environment of `env` and nothing else: with no user
 * file there is no home, so none is read.
 */
export const settingsLayer = (
  text: string,
  options?: { readonly user?: string; readonly env?: Readonly<Record<string, string>> },
) => {
  const files: Readonly<Record<string, string>> = {
    [FILE]: text,
    ...(options?.user === undefined ? {} : { [USER_FILE]: options.user }),
  };

  return SettingGroup.layer(Settings.group, { version: "0.0.0", repo: "/work" }).pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(FileSystem.FileSystem)(
          FileSystem.makeNoop({
            readFileString: (path) => {
              const found = files[path];

              return found === undefined ? FileSystem.makeNoop({}).readFileString(path) : Effect.succeed(found);
            },
          }),
        ),
        Path.layer,
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({
            ...(options?.user === undefined ? {} : { FABRIKALFA_HOME: "/people" }),
            ...options?.env,
          }),
        ),
      ),
    ),
  );
};

// ---- GitHub's answers

export {
  APP_ROUTE,
  APP_ROUTES,
  answers,
  BOT,
  HOST,
  type Host,
  INSTALLATION_ROUTE,
  WHY,
  REVOKE_ROUTE,
  REVOKED,
  TOKEN_ROUTE,
  USER_ROUTE,
} from "./github-answers.test-support.ts";

// ---- the world

/** How a law's ledger fails: at the k-th append of the run, unreachable or refusing the entry as too big. */
export interface Breaks {
  readonly at: number;
  readonly as: "Unreachable" | "TooBig";
  readonly afterCommit?: boolean;
  readonly times?: number;
}

/** One ask's world: the settings file's text, the Worker's env, GitHub's answers and the ledger's break, if any. */
export interface World {
  readonly file: string;
  readonly env: Readonly<Record<string, string>>;
  readonly answers: ReadonlyArray<GitHubTest.Answer>;
  readonly breaks?: Breaks;
  readonly overlap?: boolean;
  readonly ledgerEvents?: Array<string>;
  readonly pauseWrite?: Deferred.Deferred<void>;
}

/** What one run did: the answer, every entry the ledger kept, the records, what GitHub saw, the appends tried, the spans and the logs. */
export interface Run {
  readonly status: number;
  readonly headers: ReadonlyArray<readonly [string, string]>;
  readonly body: string;
  readonly entries: ReadonlyArray<Entry>;
  readonly records: ReadonlyArray<Kept>;
  readonly seen: ReadonlyArray<Seen>;
  readonly appends: number;
  readonly reads: number;
  readonly spans: ReadonlyArray<Tracer.Span>;
  readonly logs: ReadonlyArray<string>;
  readonly failures: ReadonlyArray<string>;
}

/** A RemoteLedger that passes every call to `inner`, and fails the `breaks.at`-th append as told; it counts every append. */
const counted = (
  inner: RemoteLedger["Service"],
  { breaks, ledgerEvents }: World,
  count: { n: number; starts: number },
  overlap: Deferred.Deferred<void> | undefined,
): RemoteLedger["Service"] => ({
  ...inner,
  append: (stream, id, entry, options) =>
    Effect.suspend(() => {
      count.n += 1;

      const append = inner.append(stream, id, entry, options).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            ledgerEvents?.push(entry.type);
          }),
        ),
      );
      if (breaks !== undefined && count.n >= breaks.at && count.n < breaks.at + (breaks.times ?? 1)) {
        const broken: Refusal | Failure =
          breaks.as === "Unreachable"
            ? new Unreachable({ cause: Redacted.make("the law broke the ledger") })
            : new TooBig({ limit: 1, bytes: 2 });

        return breaks.afterCommit === true ? Effect.andThen(append, Effect.fail(broken)) : Effect.fail(broken);
      }

      if (overlap !== undefined && entry.type === "VariableWriteStarted" && count.starts < 2) {
        count.starts += 1;
        return Effect.andThen(
          count.starts === 2 ? Deferred.succeed(overlap, undefined) : Deferred.await(overlap),
          append,
        );
      }
      return append;
    }),
});

const decodeBody = Schema.decodeUnknownSync(Schema.toCodecJson(GrantRecord));

const decodeRecord = (entry: Entry): Kept => decodeBody(entry.body);

/** Every entry the ledger holds, stream by stream. */
const everything = (ledger: RemoteLedger["Service"]) =>
  ledger.streams("").pipe(
    Stream.flatMap((stream) => ledger.read(stream, Revision.make(0))),
    Stream.runCollect,
    Effect.orDie,
  );

/** What a program in the world may need. */
type Needs =
  | RemoteLedger
  | Effect.Services<typeof Settings.group>
  | RelationshipStore
  | Secrets.Secrets
  | CloudflareStore.WorkerVersion
  | HttpClient.HttpClient
  | Digest.Digest
  | SecureRandom.SecureRandom;

/** Runs `program` in `world`, under a recording tracer and logger, and gives what happened. */
const within = <A>(
  world: World,
  program: () => Effect.Effect<A, never, Needs>,
  answer: (value: A) => Effect.Effect<Pick<Run, "status" | "headers" | "body" | "failures">>,
): Effect.Effect<Run> =>
  Effect.gen(function* () {
    const github = GitHubTest.httpClient(world.answers);
    const pause = world.pauseWrite;
    const client =
      pause === undefined
        ? github.layer
        : Layer.effect(
            HttpClient.HttpClient,
            HttpClient.HttpClient.use((http) =>
              Effect.succeed(
                http.pipe(
                  HttpClient.transform((response, request) =>
                    request.method === "POST" && request.url.endsWith("/actions/variables")
                      ? Effect.andThen(response, Effect.andThen(Deferred.succeed(pause, undefined), Effect.never))
                      : response,
                  ),
                ),
              ),
            ),
          ).pipe(Layer.provide(github.layer));
    const count = { n: 0, starts: 0 };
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

    const memory = yield* Effect.provide(RemoteLedger, MemoryLedger.layer());
    const overlap = world.overlap === true ? yield* Deferred.make<void>() : undefined;
    const ledger = Layer.succeed(RemoteLedger, counted(memory, world, count, overlap));
    const settings = settingsLayer(world.file);
    const reads = { n: 0 };
    const relationships = Layer.effect(
      RelationshipStore,
      Effect.map(Effect.service(RelationshipStore), (store) =>
        RelationshipStore.of({ read: Effect.suspend(() => ((reads.n += 1), store.read)) }),
      ),
    ).pipe(
      Layer.provide(Layer.unwrap(Effect.map(Settings.group, (values) => Relationships.layer(values.relationships)))),
      Layer.provide(settings),
    );
    const worker = CloudflareStore.layer({ env: world.env, version: { id: "law-version" } });
    const secrets = Layer.unwrap(Effect.map(Settings.group, (values) => Grant.secrets(values))).pipe(
      Layer.provide([settings, SecretsLedger.layer, worker]),
      Layer.provide(ledger),
    );

    const value = yield* program().pipe(
      Effect.provide(
        Layer.mergeAll(
          settings,
          relationships,
          ledger,
          secrets,
          worker,
          client,
          Digest.layerWebCrypto,
          SecureRandom.layerWebCrypto,
        ),
      ),
      Effect.withTracer(tracer),
      Effect.provide(Logger.layer([logger])),
      Effect.provideService(References.MinimumLogLevel, "All"),
      Effect.orDie,
    );
    const answered = yield* answer(value);
    const entries = yield* everything(memory);

    return {
      ...answered,
      entries,
      records: entries.filter((entry) => entry.stream === STREAM).map((entry) => decodeRecord(entry)),
      seen: seenBy(github),
      appends: count.n,
      reads: reads.n,
      spans,
      logs,
    };
  });

const ORIGIN = "https://fabrikalfa.invalid";

/** The commit the Worker of every law runs. */
export const COMMIT = Commit.make("0123456789abcdef0123456789abcdef01234567");

interface RequestInput {
  readonly method: string;
  readonly path?: string;
  readonly authorization?: string;
  readonly body?: string;
}

const requestIn = (request: RequestInput) =>
  Routes.serve(COMMIT).pipe(
    Effect.provideService(
      HttpServerRequest.HttpServerRequest,
      HttpServerRequest.fromWeb(
        new Request(`${ORIGIN}${request.path ?? "/grants"}`, {
          method: request.method,
          headers: request.authorization === undefined ? {} : { authorization: request.authorization },
          ...(request.body === undefined ? {} : { body: request.body }),
        }),
      ),
    ),
  );

const responseOf = (response: HttpServerResponse.HttpServerResponse) =>
  Effect.gen(function* () {
    const web = HttpServerResponse.toWeb(response);
    const body = yield* Effect.orDie(HttpClientResponse.fromWeb(HttpClientRequest.get(ORIGIN), web).text);
    return { status: web.status, headers: [...web.headers.entries()], body, failures: [] };
  });

/** Sends one request to the grant route in `world`. */
export const send = (world: World, request: RequestInput): Effect.Effect<Run> =>
  within(world, () => requestIn(request), responseOf);

/** Runs requests in one Worker and ledger, with an optional gate at the competing start appends. */
export const sendTogether = (world: World, requests: ReadonlyArray<RequestInput>): Effect.Effect<Run> =>
  within(
    world,
    () => Effect.forEach(requests, requestIn, { concurrency: world.overlap === true ? "unbounded" : 1 }),
    (responses) =>
      Effect.forEach(responses, responseOf).pipe(
        Effect.map((outcomes) => ({ status: 0, headers: [], body: JSON.stringify(outcomes), failures: [] })),
      ),
  );

/** Interrupts after the stand-in received the mutation, before the caller gets its result. */
export const interruptWrite = (world: World, request: RequestInput): Effect.Effect<Run> =>
  Effect.flatMap(Deferred.make<void>(), (pauseWrite) =>
    within(
      { ...world, pauseWrite },
      () =>
        Effect.gen(function* () {
          const writing = yield* Effect.forkChild(requestIn(request));
          yield* Deferred.await(pauseWrite);
          yield* Fiber.interrupt(writing);
          return yield* requestIn(request);
        }),
      responseOf,
    ),
  );

/** Runs `Grant.grant` itself as `asker`, so a stop's whole cause is seen: `failures` holds its `Cause.pretty`. */
export const grantDirect = (
  world: World,
  asker: Asker,
  wanted: { readonly repository: string; readonly actions: ReadonlyArray<Action> },
): Effect.Effect<Run> =>
  within(
    world,
    () =>
      Effect.exit(
        Grant.grant(Schema.decodeSync(Settings.AskerName)(asker.name), Schema.decodeUnknownSync(Grant.Wanted)(wanted)),
      ),
    (exit) =>
      Effect.succeed({
        status: 0,
        headers: [],
        body: Exit.isSuccess(exit) && exit.value._tag !== "Variable" ? JSON.stringify(exit.value.records) : "",
        failures: Exit.isFailure(exit) ? [Cause.pretty(exit.cause)] : [],
      }),
  );

/** The text a span holds: its name, its attributes, its events, and the cause it ended with, if it failed. */
export const spanText = (span: Tracer.Span): string =>
  [
    span.name,
    span.status._tag === "Ended" && Exit.isFailure(span.status.exit) ? Cause.pretty(span.status.exit.cause) : "",
    ...[...span.attributes].map(
      ([key, value]) => `${key}=${Predicate.isString(value) ? value : JSON.stringify(value)}`,
    ),
    JSON.stringify(Predicate.hasProperty(span, "events") ? span.events : [], (_, each) =>
      Predicate.isBigInt(each) ? String(each) : each,
    ),
  ].join("\n");

/** Asks for a grant through the route as `asker`, with a JSON body of `wanted`. */
export const ask = (
  world: World,
  asker: Asker,
  wanted: { readonly repository: string; readonly actions: ReadonlyArray<Action> },
): Effect.Effect<Run> =>
  send(world, { method: "POST", authorization: `Bearer ${asker.token}`, body: JSON.stringify(wanted) });

// ---- generators

const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum }))).pipe(Arbitrary.map((n) => n + 0));

export const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((index) => Arr.getUnsafe(choices, index)));

const HEX = "0123456789abcdef";

const text = (alphabet: string, min: number, max: number): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(pick(alphabet.split("")), { minLength: min, maxLength: max }).pipe(
    Arbitrary.map((chars) => chars.join("")),
  );

/** A bearer token: 32 random bytes as hex. */
export const token = text(HEX, 64, 64);

/** (a) An asker name: lowercase words with single hyphens. */
export const askerName = Arbitrary.array(text("abcdefghijklmnopqrstuvwxyz0123456789", 1, 6), {
  minLength: 1,
  maxLength: 3,
}).pipe(
  Arbitrary.map((words) => words.join("-")),
  Arbitrary.filter((name) => /^[a-z]/u.test(name)),
);

/** (a) One to three askers of different names, each with its own token. */
export const askers = Arbitrary.array(Arbitrary.all({ name: askerName, token }), { minLength: 1, maxLength: 3 }).pipe(
  Arbitrary.map((drawn) =>
    drawn
      .filter((each, at) => drawn.findIndex((other) => other.name === each.name) === at)
      .map(({ name, token: drawnToken }): Asker => ({ name, binding: bindingOf(name), token: drawnToken })),
  ),
);

/** The repositories a draw asks on: this one among them. */
export const REPOSITORIES = ["kamp-us/tea-fabrika", "kamp-us/other", "o/r"] as const;

/** (b) An ask: a repository and one to four actions, repeats allowed. */
export const wanted = Arbitrary.all({
  repository: pick(REPOSITORIES),
  actions: Arbitrary.array(pick(ACTIONS), { minLength: 1, maxLength: 4 }),
});

/** An instant on the app's clock, in milliseconds since 1970: after 1970 and before any grant the stand-in gives runs out (2099). */
export const instant = between(1, 4_000_000_000_000);

/** An App id. */
export const appId = between(1, 9_999_999);

/** The Worker's env for a draw: the key, and each asker's hash under its binding. */
export const envOf = (key: string, drawn: ReadonlyArray<Asker>): Readonly<Record<string, string>> => ({
  GITHUB_APP_KEY: key,
  ...Object.fromEntries(drawn.map((asker) => [asker.binding, sha256(asker.token)])),
});

/** (r) Rows for other askers and other repositories that change nothing for `asker` on `repository`. */
export const unrelated = (askersDrawn: ReadonlyArray<Asker>, asker: Asker, repository: string): ReadonlyArray<Row> =>
  askersDrawn.flatMap((other) =>
    REPOSITORIES.flatMap((each) =>
      other.name === asker.name && each === repository
        ? []
        : [holds(other.name, "read", each), holds(other.name, "open", each)],
    ),
  );

/** An App id of 0 or less. */
export const nonPositive = Schema.Int.check(Schema.isBetween({ minimum: -1_000_000, maximum: 0 }));
