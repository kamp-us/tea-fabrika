// Throwaway keys, settings and input generators shared by the grant laws.
import { createHash, createVerify, generateKeyPairSync } from "node:crypto";

import { SettingGroup } from "@kalfa/config";
import {
  Arbitrary,
  Array as Arr,
  ConfigProvider,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Predicate,
  Schema,
} from "effect";

import { DIGEST_BINDING } from "./github-answers.test-support.ts";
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

export const encodings = (mark: string): ReadonlyArray<string> => {
  const bytes = Buffer.from(mark);
  return [
    mark,
    JSON.stringify(mark).slice(1, -1),
    encodeURIComponent(mark),
    bytes.toString("base64"),
    bytes.toString("base64url"),
    bytes.toString("hex"),
  ];
};

export const keyWindowsOf = (pem: string): ReadonlySet<string> =>
  new Set([
    ...encodings(pemBody(pem)).flatMap(windows),
    ...encodings(pem).slice(1).flatMap(windows),
  ]);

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

/** What the signer and issuer checks learned, without returning the JWT. */
export const jwtProof = (token: string | undefined, publicPem: string) => {
  const jwt = Option.getOrUndefined(readJwt(token ?? "", publicPem));
  return { verified: jwt?.verified === true, issuer: String(jwt?.iss) };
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

  return ACTIONS.filter((action) =>
    NEEDS[action].every(([name, level]) => (held.get(name) ?? 0) >= level),
  );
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
export const FETCHER: Row = {
  subject: "app:fabrikalfa",
  relation: "fetcher",
  object: "secret:github/app-key",
};

/** What a settings file holds. */
export interface SettingsFile {
  readonly appId: number;
  readonly askers: ReadonlyArray<Asker>;
  readonly rows: ReadonlyArray<Row>;
}

/** The Worker secret an asker's hash is under: `ASKER_<NAME>_SHA256`. */
export const bindingOf = (name: string): string =>
  `ASKER_${name.toUpperCase().replaceAll("-", "_")}_SHA256`;

const quoted = (text: string): string => JSON.stringify(text);

/** A settings file's text. `longest-wait` is 0, so a 5xx fails at once. */
export const tomlOf = (
  file: SettingsFile,
  options?: {
    readonly appId?: string | null;
    readonly omit?: ReadonlyArray<"askers" | "relationships">;
  },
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

              return found === undefined
                ? FileSystem.makeNoop({}).readFileString(path)
                : Effect.succeed(found);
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
  DIGEST_BINDING,
  HOST,
  type Host,
  INSTALLATION_ROUTE,
  WHY,
  REVOKE_ROUTE,
  REVOKED,
  TOKEN_ROUTE,
  USER_ROUTE,
} from "./github-answers.test-support.ts";

// ---- generators

const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum }))).pipe(
    Arbitrary.map((n) => n + 0),
  );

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
export const askers = Arbitrary.array(Arbitrary.all({ name: askerName, token }), {
  minLength: 1,
  maxLength: 3,
}).pipe(
  Arbitrary.map((drawn) =>
    drawn
      .filter((each, at) => drawn.findIndex((other) => other.name === each.name) === at)
      .map(({ name, token: drawnToken }): Asker => ({
        name,
        binding: bindingOf(name),
        token: drawnToken,
      })),
  ),
);

/** The repositories a draw asks on: this one among them. */
export const REPOSITORIES = ["kamp-us/tea-fabrika", "kamp-us/other", "o/r"] as const;

/** (b) A valid bare grant: a repository and one to four bare actions, repeats allowed. Push belongs to the typed commit ask. */
export const wanted = Arbitrary.all({
  repository: pick(REPOSITORIES),
  actions: Arbitrary.array(pick(ACTIONS.filter((action) => action !== "push")), {
    minLength: 1,
    maxLength: 4,
  }),
});

/** An instant on the app's clock, in milliseconds since 1970: after 1970 and before any grant the stand-in gives runs out (2099). */
export const instant = between(1, 4_000_000_000_000);

/** An App id. */
export const appId = between(1, 9_999_999);

/** The laws' own digest key, 32 bytes as base64 text, for a law that does not draw one. */
export const DIGEST_KEY = createHash("sha256").update("a key for laws only").digest("base64");

/** A request id: 1 to 40 of the characters the Ledger takes in an id. */
export const requestId = text(
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_.:-",
  1,
  40,
);

/** `count` drawn bytes as standard base64 text. */
export const base64Of = (count: number) =>
  text(HEX, count * 2, count * 2).pipe(
    Arbitrary.map((digits) => Buffer.from(digits, "hex").toString("base64")),
  );

/** A digest key as the Worker secret holds one: 32 random bytes as base64 text. */
export const digestKey = base64Of(32);

/** The tags of the four asks for a bot write: only these carry a request id. */
const BOT_WRITES: ReadonlyArray<unknown> = [
  "CommentOnIssue",
  "OpenChangeRequest",
  "CloseChangeRequest",
  "CommitOnBranch",
];

let requests = 0;

/** A bot write's body with a request id of its own, a new one for each call; any other body, or one that has an id, as it is. */
export const identified = (input: unknown): unknown =>
  Predicate.isObject(input) &&
  Predicate.hasProperty(input, "_tag") &&
  BOT_WRITES.includes(input._tag) &&
  !("request" in input)
    ? { ...input, request: `law-${requests++}` }
    : input;

/** The Worker's env for a draw: the App's key, the digest key, and each asker's hash under its binding. */
export const envOf = (
  key: string,
  drawn: ReadonlyArray<Asker>,
): Readonly<Record<string, string>> => ({
  GITHUB_APP_KEY: key,
  [DIGEST_BINDING]: DIGEST_KEY,
  ...Object.fromEntries(drawn.map((asker) => [asker.binding, sha256(asker.token)])),
});

/** (r) Rows for other askers and other repositories that change nothing for `asker` on `repository`. */
export const unrelated = (
  askersDrawn: ReadonlyArray<Asker>,
  asker: Asker,
  repository: string,
): ReadonlyArray<Row> =>
  askersDrawn.flatMap((other) =>
    REPOSITORIES.flatMap((each) =>
      other.name === asker.name && each === repository
        ? []
        : [holds(other.name, "read", each), holds(other.name, "open", each)],
    ),
  );

/** An App id of 0 or less. */
export const nonPositive = Schema.Int.check(Schema.isBetween({ minimum: -1_000_000, maximum: 0 }));
