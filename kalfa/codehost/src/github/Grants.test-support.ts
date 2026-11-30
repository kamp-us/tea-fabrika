// The values and generators the access grant laws of `@kalfa/codehost/github` share: the test's own copy of what each action needs of
// GitHub (written again here, not imported, so a wrong row in the product turns a law red), a fake GitHub over a cell that answers the
// installation, token and user routes in GitHub's own JSON (the subject the shared grant suite runs on), the token answers (k1) to (k11),
// the client failures (f1) to (f9) at each of the three steps, and grants made over a stand-in `give` for the `granted` laws.
//
// The fake answers by GitHub's route text and reads what each request carried, so a layer that sends another route, another
// login or another body is seen.
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Context, DateTime, Duration, Effect, Hash, Layer, Option, Random, Redacted, Ref, Schema } from "effect";
import * as AccessGrant from "../AccessGrant.ts";
import type * as CodeHostTest from "../CodeHostTest.ts";
import type * as Errors from "../Errors.ts";
import * as HostAccount from "../HostAccount.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import type * as Settings from "../Settings.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";

type Action = AccessGrant.Action;

type Level = "read" | "write";

// ---------------------------------------------------------------------------------------------------------
// The test's own table: what each action needs of GitHub
// ---------------------------------------------------------------------------------------------------------

/** What each action needs of GitHub, by GitHub's permission names, as the plan's table says. */
const TABLE: Readonly<Record<Action, Readonly<Record<string, Level>>>> = {
  read: { contents: "read", pull_requests: "read", issues: "read", checks: "read", statuses: "read" },
  push: { contents: "write" },
  open: { pull_requests: "write" },
  close: { pull_requests: "write" },
  postCheck: { checks: "write", statuses: "write" },
  comment: { issues: "write" },
  putRefRule: { administration: "write" },
  putHostSettings: { administration: "write" },
};

const RANK: Readonly<Record<string, number>> = { read: 1, write: 2, admin: 3 };

/** The permissions an ask of these actions sends: each row joined, the higher level winning. */
export const tableNeeds = (actions: ReadonlyArray<Action>): Readonly<Record<string, Level>> => {
  const joined: Record<string, Level> = {};

  for (const action of actions) {
    for (const [name, level] of Object.entries(TABLE[action])) {
      const held = joined[name];

      joined[name] = held === undefined || (RANK[level] ?? 0) > (RANK[held] ?? 0) ? level : held;
    }
  }

  return joined;
};

/** The actions these permissions open by the test's table: each whose every need is held at its level or higher. */
export const tableOpened = (permissions: Readonly<Record<string, string>>): ReadonlyArray<Action> =>
  AccessGrant.ACTIONS.filter((action) =>
    Object.entries(TABLE[action]).every(([name, level]) => (RANK[permissions[name] ?? ""] ?? 0) >= (RANK[level] ?? 0)),
  );

/** The least GitHub opens for an ask: what the permissions it sends open. */
export const leastOpened = (actions: ReadonlyArray<Action>): ReadonlyArray<Action> => tableOpened(tableNeeds(actions));

/** Every subset of `ACTIONS`, all 256, each in the order of `ACTIONS`. */
export const SUBSETS: ReadonlyArray<ReadonlyArray<Action>> = Array.from(
  { length: 2 ** AccessGrant.ACTIONS.length },
  (_, mask) => AccessGrant.ACTIONS.filter((_, index) => (mask & (1 << index)) !== 0),
);

/**
 * The plan's three rows of what GitHub adds to an ask, said a second way: the other of `open` and `close`, the other of `putRefRule` and
 * `putHostSettings`, and `read` when the ask already holds a write of each of `read`'s five permissions.
 */
export const addedByRows = (actions: ReadonlyArray<Action>): ReadonlyArray<Action> => {
  const has = (action: Action) => actions.includes(action);
  const added = new Set<Action>();

  if (has("open") !== has("close")) {
    added.add(has("open") ? "close" : "open");
  }

  if (has("putRefRule") !== has("putHostSettings")) {
    added.add(has("putRefRule") ? "putHostSettings" : "putRefRule");
  }

  if (!has("read") && has("push") && (has("open") || has("close")) && has("comment") && has("postCheck")) {
    added.add("read");
  }

  return AccessGrant.ACTIONS.filter((action) => added.has(action));
};

// ---------------------------------------------------------------------------------------------------------
// The fake GitHub over a cell
// ---------------------------------------------------------------------------------------------------------

const INSTALLATION_ROUTE = "GET /repos/{owner}/{repo}/installation";

export const TOKEN_ROUTE = "POST /app/installations/{installation_id}/access_tokens";

export const USER_ROUTE = "GET /users/{username}";

/** The App's slug, which names its own user. */
export const SLUG = "a-test-app";

/** GitHub's JSON of a token answer, as the fake writes it before a case changes it. */
export interface TokenJson {
  readonly token: string;
  readonly expires_at: string;
  readonly permissions?: unknown;
  readonly repository_selection?: unknown;
  readonly repositories?: ReadonlyArray<{ readonly id: number; readonly name: string; readonly full_name: string }>;
}

/** A client failure the fake gives at one route in place of its answer: a reply GitHub sent, or a failure of the service. */
export type Broken =
  | { readonly _tag: "Reply"; readonly status: number; readonly body: string }
  | { readonly _tag: "Fails"; readonly error: GitHub.GitHubError | GitHub.RateLimited };

interface Faked {
  readonly seed: CodeHostTest.GrantSeed;
  readonly trouble: Option.Option<CodeHostTest.GrantTrouble>;
  readonly handed: ReadonlyArray<Redacted.Redacted<string>>;
  readonly sent: ReadonlyArray<GitHub.Request>;
  /** How a case changes the token answer. */
  readonly token: (written: TokenJson) => unknown;
  /** The route that fails, and how. */
  readonly broken: Option.Option<readonly [route: string, how: Broken]>;
}

/** The cell the fake answers from, and its controls. */
class Granting extends Context.Service<Granting, Ref.Ref<Faked>>()("@kalfa/codehost/github/test/Granting") {}

/** The installation id GitHub gives a repository: the same for the same path in any letter case. */
export const installationOf = (path: string): number => (Hash.string(path.toLowerCase()) >>> 1) + 1;

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" } as const;

const reply = (status: number, value: unknown): GitHub.Reply => ({
  status,
  headers: JSON_HEADERS,
  body: JSON.stringify(value),
});

const BAD_CREDENTIALS = reply(401, { message: "Bad credentials" });

const NOT_FOUND = reply(404, { message: "Not Found" });

/** A new token, its own each time: two random whole numbers in base 36. */
const newToken: Effect.Effect<string> = Effect.map(
  Effect.all([Random.nextIntBetween(0, 2 ** 40), Random.nextIntBetween(0, 2 ** 40)]),
  ([high, low]) => `ghs_${high.toString(36)}x${low.toString(36)}`,
);

/** The permissions a token request asked for, read off its body. */
const askedPermissions = (body: unknown): Readonly<Record<string, string>> =>
  Schema.decodeUnknownOption(Schema.Struct({ permissions: Schema.Record(Schema.String, Schema.String) }))(body).pipe(
    Option.map((each) => each.permissions),
    Option.getOrElse(() => ({})),
  );

/** The installed path a request names, found in any letter case, as GitHub finds a repository. */
const installedAt = (now: Faked, path: string): Option.Option<RepositoryPath> =>
  Option.fromNullishOr(now.seed.installed.find((each) => each.toLowerCase() === path.toLowerCase()));

const answer = (
  now: Faked,
  request: GitHub.Request,
  at: DateTime.Utc,
  token: string,
): readonly [GitHub.Reply, Faked] => {
  switch (request.route) {
    case INSTALLATION_ROUTE: {
      if (request.auth._tag !== "App") {
        return [BAD_CREDENTIALS, now];
      }

      const path = `${request.params["owner"]}/${request.params["repo"]}`;

      return Option.match(installedAt(now, path), {
        onNone: () => [NOT_FOUND, now] as const,
        onSome: (installed) =>
          [reply(200, { id: installationOf(installed), app_slug: SLUG, target_type: "Organization" }), now] as const,
      });
    }
    case TOKEN_ROUTE: {
      if (request.auth._tag !== "App") {
        return [BAD_CREDENTIALS, now];
      }

      if (Option.isSome(now.trouble)) {
        const tag = now.trouble.value._tag;

        return [
          tag === "HostUnavailable"
            ? reply(503, { message: "Service unavailable" })
            : tag === "HostRefused"
              ? reply(403, { message: "Resource not accessible by integration" })
              : reply(201, {}),
          now,
        ];
      }

      const installed = now.seed.installed.find(
        (each) => String(installationOf(each)) === request.params["installation_id"],
      );

      if (installed === undefined) {
        return [NOT_FOUND, now];
      }

      const permissions = Option.match(now.seed.opens, {
        onNone: () => askedPermissions(request.body),
        onSome: tableNeeds,
      });
      const written: TokenJson = {
        token,
        expires_at: DateTime.formatIso(DateTime.addDuration(at, now.seed.lasts)),
        permissions: { ...permissions, metadata: "read" },
        repository_selection: "selected",
        repositories: [
          { id: installationOf(installed), name: installed.slice(installed.indexOf("/") + 1), full_name: installed },
        ],
      };

      return [reply(201, now.token(written)), { ...now, handed: [...now.handed, Redacted.make(token)] }];
    }
    case USER_ROUTE: {
      const handed = request.auth._tag === "Token" ? Redacted.value(request.auth.token) : undefined;

      if (handed === undefined || !now.handed.some((each) => Redacted.value(each) === handed)) {
        return [BAD_CREDENTIALS, now];
      }

      return request.params["username"] === `${SLUG}[bot]`
        ? [reply(200, { id: now.seed.account.id, login: now.seed.account.name, type: "Bot" }), now]
        : [NOT_FOUND, now];
    }
    default:
      return [reply(500, { message: `the fake does not answer ${request.route}` }), now];
  }
};

const POLL = Duration.seconds(30);

/**
 * A reply sent as `@kalfa/github/test`'s fake sends one, so a reply GitHub marks as a rate limit fails `RateLimited`, as a real
 * service's does when the wait would pass `github.longest-wait`. The fake is told never to wait, so the limit fails at once.
 */
const asGitHub = (request: GitHub.Request, reply: GitHub.Reply) =>
  GitHub.GitHub.use((github) => github.send(request)).pipe(
    Effect.provide(GitHubTest.layer([{ route: request.route, reply: () => reply }], { longestWait: "0 seconds" })),
  );

/** A `GitHub` service that answers from the cell, keeps each request it is sent, and gives a broken route's failure in its place. */
const fake: Layer.Layer<GitHub.GitHub, never, Granting> = Layer.effect(
  GitHub.GitHub,
  Granting.use((cell) =>
    Effect.succeed(
      GitHub.GitHub.of({
        send: (request) =>
          Effect.gen(function* () {
            const at = yield* DateTime.now;
            const token = yield* newToken;
            const now = yield* Ref.updateAndGet(cell, (held) => ({ ...held, sent: [...held.sent, request] }));
            const broken = Option.filter(now.broken, ([route]) => route === request.route);

            if (Option.isSome(broken)) {
              const [, how] = broken.value;

              return how._tag === "Reply"
                ? yield* asGitHub(request, { status: how.status, headers: JSON_HEADERS, body: how.body })
                : yield* Effect.fail(how.error);
            }

            return yield* asGitHub(request, yield* Ref.modify(cell, (held) => answer(held, request, at, token)));
          }),
        poll: POLL,
      }),
    ),
  ),
);

/** A new cell of this seed: no trouble, nothing handed out, nothing sent, the token answer as written, and no route broken. */
const cellOf = (
  seed: CodeHostTest.GrantSeed,
  how: Partial<Pick<Faked, "token" | "broken">> = {},
): Layer.Layer<Granting> =>
  Layer.effect(
    Granting,
    Ref.make<Faked>({
      seed,
      trouble: Option.none(),
      handed: [],
      sent: [],
      token: (written) => written,
      broken: Option.none(),
      ...how,
    }),
  );

/** The grants of `/github` over the fake, with this cell. */
export const grantsOn = (
  seed: CodeHostTest.GrantSeed,
  settings: Settings.GrantValues,
  how: Partial<Pick<Faked, "token" | "broken">> = {},
): Layer.Layer<AccessGrant.AccessGrants | Granting> =>
  CodeHostGitHub.grants(settings).pipe(Layer.provide(fake), Layer.provideMerge(cellOf(seed, how)));

/** What the fake holds now. */
export const held: Effect.Effect<Faked, never, Granting> = Granting.use(Ref.get);

/** The shared grant suite's subject: `grants` over the fake GitHub of a seed. */
export const grantSubject: CodeHostTest.GrantSubject<Granting> = {
  host: (seed, settings) => grantsOn(seed, settings),
  fail: (trouble) => Granting.use((cell) => Ref.update(cell, (now) => ({ ...now, trouble }))),
  secrets: Effect.map(held, (now) => now.handed),
};

// ---------------------------------------------------------------------------------------------------------
// (f1) to (f9): the client failures at each step
// ---------------------------------------------------------------------------------------------------------

/** One client failure, the error Code hosting must give for it, and the tag its hidden cause must have. */
interface StepFailure {
  readonly label: string;
  readonly broken: Broken;
  readonly expected: "HostUnavailable" | `HostRefused ${Errors.HostRefused["reason"]}` | "HostUnreadable";
  /** The reason the hidden cause holds, or `RateLimited` for a rate limit. */
  readonly cause: "ClientError" | "ServerError" | "Unavailable" | "Undecodable" | "LoginFailed" | "RateLimited";
}

const fails = (operation: string, reason: GitHub.GitHubError["reason"]): Broken => ({
  _tag: "Fails",
  error: new GitHub.GitHubError({ operation, reason }),
});

const replies = (status: number, value: unknown): Broken => ({ _tag: "Reply", status, body: JSON.stringify(value) });

/** (f1) to (f9) at one route: every class of the plan's failure table. */
export const stepFailures = (route: string, until: DateTime.Utc): ReadonlyArray<StepFailure> => [
  {
    label: "(f1) 404",
    broken: replies(404, { message: "Not Found" }),
    expected: "HostRefused missing",
    cause: "ClientError",
  },
  {
    label: "(f2) 422",
    broken: replies(422, { message: "The permissions requested are not granted to this installation." }),
    expected: "HostRefused denied",
    cause: "ClientError",
  },
  {
    label: "(f3) 403",
    broken: replies(403, { message: "Forbidden" }),
    expected: "HostRefused denied",
    cause: "ClientError",
  },
  {
    label: "(f3) 401",
    broken: replies(401, { message: "Bad credentials" }),
    expected: "HostRefused login",
    cause: "ClientError",
  },
  // GitHub's 429 is a rate limit: the client fails `RateLimited` for it (PR 2706), never a `ClientError`.
  {
    label: "(f6) a 429",
    broken: replies(429, { message: "Too many" }),
    expected: "HostUnavailable",
    cause: "RateLimited",
  },
  { label: "(f4) 500", broken: replies(500, {}), expected: "HostUnavailable", cause: "ServerError" },
  { label: "(f4) 503", broken: replies(503, {}), expected: "HostUnavailable", cause: "ServerError" },
  {
    label: "(f5) Unavailable",
    broken: fails(route, new GitHub.Unavailable({ mayHaveApplied: false, cause: new Error("socket hang up") })),
    expected: "HostUnavailable",
    cause: "Unavailable",
  },
  {
    label: "(f6) RateLimited",
    broken: { _tag: "Fails", error: new GitHub.RateLimited({ operation: route, until, limit: "primary" }) },
    expected: "HostUnavailable",
    cause: "RateLimited",
  },
  {
    label: "(f7) LoginFailed over KeyRefused",
    broken: fails(
      route,
      new GitHub.LoginFailed({ login: "app", cause: new GitHub.KeyRefused({ message: "only PKCS#8 is taken" }) }),
    ),
    expected: "HostRefused login",
    cause: "LoginFailed",
  },
  {
    label: "(f8) LoginFailed over a 5xx",
    broken: fails(
      route,
      new GitHub.LoginFailed({ login: "app", cause: new GitHub.ServerError({ status: 502, mayHaveApplied: false }) }),
    ),
    expected: "HostUnavailable",
    cause: "LoginFailed",
  },
  {
    label: "(f9) an unreadable answer",
    broken: replies(route === TOKEN_ROUTE ? 201 : 200, { id: "not a number", token: 7 }),
    expected: "HostUnreadable",
    cause: "Undecodable",
  },
];

/** How many classes `stepFailures` holds. */
export const STEP_FAILURES = 12;

/** The three steps of a grant, in the order they are sent. */
export const STEPS = [INSTALLATION_ROUTE, TOKEN_ROUTE, USER_ROUTE] as const;

// ---------------------------------------------------------------------------------------------------------
// Grants for `granted`, made over a stand-in `give`
// ---------------------------------------------------------------------------------------------------------

/** The secret of a stand-in grant: marked, so a law finds it in any request. */
export const GRANT_SECRET = "ghs_«a-stand-in-grant»";

/** A grant of these actions on this repository until `expires`, made by the core over a stand-in `give`, at `at`. */
export const grantOf = (
  repository: RepositoryPath,
  actions: ReadonlyArray<Action>,
  expires: DateTime.Utc,
): Effect.Effect<AccessGrant.AccessGrant> => {
  const service = AccessGrant.make(
    {
      give: () =>
        Effect.succeed({
          account: new HostAccount.HostAccount({ id: HostAccount.AccountId.make(4242), name: "a-test-app[bot]" }),
          repositories: [repository],
          actions,
          expires,
          secret: Redacted.make(GRANT_SECRET),
        }),
      gives: AccessGrant.exactly,
    },
    { lasts: "30 days", wider: true },
  );
  const [first = "read", ...rest] = actions;
  const ask = AccessGrant.ask(repository, [first, ...rest], { proof: GrantProof });

  return service
    .grant(ask)
    .pipe(
      Effect.provideService(GrantProof, { object: AccessGrant.object(repository), actions: ask.actions }),
      Effect.orDie,
    );
};

/** The proof key the stand-in grants are asked with. */
class GrantProof extends Context.Service<GrantProof, AccessGrant.Proof>()("@kalfa/codehost/github/test/GrantProof") {}
