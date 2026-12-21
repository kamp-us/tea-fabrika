// The request laws' world (D1 to D9 and D12 of the plan for ticket 3912): one draw gives each of the four bot asks, a GitHub that answers any of
// them as told, and what a law reads of a run. The whole route runs over a ledger with the real gate; a law hands the same ledger to each send.
import type * as GitHubTest from "@kalfa/github/test";
import { Arbitrary, Deferred, Effect, Fiber, Schema } from "effect";
import { HttpClient } from "effect/http";

import { gitData, routes as git } from "./commit-answers.test-support.ts";
import {
  APP_ID,
  CLOSE_PULL_ROUTE,
  COMMENT_ROUTE,
  GET_PULL_ROUTE,
  type Host,
  ISSUE_ROUTE,
  LIST_PULLS_ROUTE,
  POST_PULL_ROUTE,
  pull,
} from "./github-answers.test-support.ts";
import * as World from "./grant-world.test-support.ts";
import * as Law from "./laws.test-support.ts";
import * as Target from "./Target.ts";

/** One drawn scene: two askers with a token each, a repository, a number, a digest key, two request ids and the words of the contents. */
export const scene = Arbitrary.all({
  name: Law.askerName,
  other: Law.askerName,
  bearer: Law.token,
  otherBearer: Law.token,
  token: Law.token,
  hex: Law.token,
  key: Law.digestKey,
  otherKey: Law.digestKey,
  repository: Law.pick(Law.REPOSITORIES),
  number: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 }))),
  word: Law.askerName,
  request: Law.requestId,
  otherRequest: Law.requestId,
}).pipe(
  Arbitrary.filter(
    (drawn) =>
      drawn.name !== drawn.other &&
      drawn.bearer !== drawn.otherBearer &&
      drawn.key !== drawn.otherKey &&
      drawn.request !== drawn.otherRequest,
  ),
);

export type Scene = typeof scene extends Arbitrary.Arbitrary<infer A> ? A : never;

export const KINDS = ["comment", "open", "close", "commit"] as const;

export type Kind = (typeof KINDS)[number];

/** The kinds whose unresolved write holds the next one on its target. */
export const HOLDING: ReadonlyArray<Kind> = ["close", "commit"];

/** An ask's JSON body. Its fields are in the order its schema writes them, which is the order the digest is taken over. */
export type Input = Schema.JsonObject;

/** The drawn text of every written field: letters with an accent in one code point, U+FFFD, and a mark no other text holds. */
const contentsOf = (drawn: Scene, field: string) =>
  `synthetic private ${field}-${drawn.word}-${drawn.hex.slice(0, 16)} caf\u00e9 \uFFFD`;

/** The bytes of the file a commit ask writes. */
export const fileOf = (drawn: Scene) => Buffer.from(contentsOf(drawn, "file"));

/** The commit ask's one repository: the only one a host commit takes. */
const COMMIT_REPOSITORY = "kamp-us/tea-fabrika";

/** Where an ask is sent: a commit's repository is fixed, the others' is drawn. */
const repositoryOf = (drawn: Scene, kind: Kind) =>
  kind === "commit" ? COMMIT_REPOSITORY : drawn.repository;

/** Each of the four asks of a scene, under `request`. */
export const inputOf = (drawn: Scene, kind: Kind, request: string = drawn.request): Input => {
  const on = { repository: drawn.repository, number: drawn.number };
  switch (kind) {
    case "comment":
      return { _tag: "CommentOnIssue", request, on, text: contentsOf(drawn, "text") };
    case "open":
      return {
        _tag: "OpenChangeRequest",
        request,
        repository: drawn.repository,
        source: `Work/${drawn.word}`,
        target: `Main-${drawn.word}`,
        title: contentsOf(drawn, "title"),
        description: contentsOf(drawn, "description"),
      };
    case "close":
      return { _tag: "CloseChangeRequest", request, on, note: contentsOf(drawn, "note") };
    case "commit":
      return {
        _tag: "CommitOnBranch",
        request,
        repository: COMMIT_REPOSITORY,
        on: {
          _tag: "OnBranch",
          branch: `fabrikalfa/try/${drawn.word}`,
          parent: `a${drawn.hex.slice(0, 39)}`,
        },
        changes: [
          [`private-path-${drawn.hex.slice(0, 16)}.txt`, fileOf(drawn).toString("base64")],
          [`private-gone-${drawn.hex.slice(0, 16)}.txt`, "absent"],
        ],
        message: contentsOf(drawn, "message"),
      };
  }
};

/** Every text of a scene that may leave in a request to GitHub and nowhere else. */
export const privateOf = (drawn: Scene): ReadonlyArray<string> => [
  ...["text", "title", "description", "note", "message", "file"].map((field) =>
    contentsOf(drawn, field),
  ),
  fileOf(drawn).toString("base64"),
  `private-path-${drawn.hex.slice(0, 16)}`,
  `private-gone-${drawn.hex.slice(0, 16)}`,
];

const json = (value: unknown, status = 200) => ({
  status,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(value),
});

/** The one route of each kind that changes GitHub for good, whose answer a law breaks. */
const WRITES: { readonly [K in Kind]: string } = {
  comment: COMMENT_ROUTE,
  open: POST_PULL_ROUTE,
  close: CLOSE_PULL_ROUTE,
  commit: git.move,
};

interface Options {
  /** Who may do what: everything for both askers, or nothing but the app's key fetch. */
  readonly allowed?: boolean;
  readonly host?: Host;
  /** How GitHub answers the write itself. */
  readonly write?: "refused" | "lost";
  /** The digest key's binding: the drawn key when left out, else this value; an `undefined` value is no binding at all. */
  readonly digestKey?: { readonly value: unknown };
  readonly appKey?: "missing";
}

const askersOf = (drawn: Scene): ReadonlyArray<Law.Asker> => [
  { name: drawn.name, binding: Law.bindingOf(drawn.name), token: drawn.bearer },
  { name: drawn.other, binding: Law.bindingOf(drawn.other), token: drawn.otherBearer },
];

/** The world an ask of `kind` runs in, with a GitHub of its own that has seen nothing yet. */
export const world = (drawn: Scene, kind: Kind, options: Options = {}): World.World => {
  const repository = repositoryOf(drawn, kind);
  const askers = askersOf(drawn);
  const parent = `a${drawn.hex.slice(0, 39)}`;
  const fixture = {
    repository,
    number: drawn.number,
    source: `Work/${drawn.word}`,
    target: `Main-${drawn.word}`,
  };
  const commits = gitData({
    commits: [parent],
    branches: [[`fabrikalfa/try/${drawn.word}`, parent]],
    made: `c${drawn.hex.slice(0, 39)}`,
    files: [`private-gone-${drawn.hex.slice(0, 16)}.txt`],
  });
  const answers: ReadonlyArray<GitHubTest.Answer> = [
    ...Law.answers({
      appId: APP_ID,
      repository,
      installationToken: `ghs_law_${drawn.token}`,
      host: options.host ?? "good",
    }),
    {
      route: ISSUE_ROUTE,
      reply: ({ params }) => json({ number: Number(params["issue_number"]) }),
    },
    {
      route: COMMENT_ROUTE,
      reply: () =>
        json(
          {
            id: drawn.number,
            html_url: `https://github.com/${repository}/issues/${drawn.number}#issuecomment-1`,
          },
          201,
        ),
    },
    { route: LIST_PULLS_ROUTE, reply: () => json([]) },
    { route: POST_PULL_ROUTE, reply: () => json(pull(fixture), 201) },
    { route: GET_PULL_ROUTE, reply: () => json(pull(fixture)) },
    { route: CLOSE_PULL_ROUTE, reply: () => json(pull({ ...fixture, state: "Closed" })) },
    ...commits.answers,
  ];
  const {
    GITHUB_APP_KEY,
    [Law.DIGEST_BINDING]: _,
    ...hashes
  } = Law.envOf(Law.keyAt(0).pkcs8, askers);
  const digestKey = options.digestKey ?? { value: drawn.key };

  return {
    file: Law.tomlOf({
      appId: APP_ID,
      askers,
      rows: [
        ...(options.allowed === false
          ? []
          : askers.flatMap((asker) =>
              Law.ACTIONS.map((action) => Law.holds(asker.name, action, repository)),
            )),
        Law.FETCHER,
      ],
    }),
    env: {
      ...hashes,
      ...(options.appKey === "missing" ? {} : { GITHUB_APP_KEY }),
      ...(digestKey.value === undefined ? {} : { [Law.DIGEST_BINDING]: digestKey.value }),
    },
    answers: answers.map((answer) =>
      options.write === undefined || answer.route !== WRITES[kind]
        ? answer
        : {
            route: answer.route,
            reply: () =>
              json({ message: "synthetic refusal" }, options.write === "refused" ? 403 : 502),
          },
    ),
  };
};

/** The signed request that carries `body`, a JSON value or its text, from the scene's first asker or its other one. */
export const signed = (drawn: Scene, body: unknown, from: "first" | "other" = "first") => ({
  method: "POST",
  authorization: `Bearer ${from === "first" ? drawn.bearer : drawn.otherBearer}`,
  body: typeof body === "string" ? body : JSON.stringify(body),
});

/** The writes of a run that GitHub saw: every request that changes something, the token's own mint and revoke left out. */
export const writes = (run: World.Run) =>
  run.seen.filter(({ route }) => Object.values(WRITES).includes(route));

/** The starts a ledger holds. */
export const starts = (run: World.Run) =>
  run.entries.filter(
    ({ stream, type }) => stream.startsWith(Target.PREFIX) && type === "WriteStarted",
  );

const Requested = Schema.Struct({ ask: Schema.String, digest: Schema.String });

/** What the ledger keeps for one asker's request: its first entry, as JSON. */
export const requestedOf = (run: World.Run, asker: string, request: string) => {
  const found = run.entries.find(
    ({ stream, type }) =>
      stream === `fabrikalfa/requests/${asker}/${request}` && type === "Requested",
  );
  if (found === undefined) throw new Error("no Requested is kept for this request");
  return Schema.decodeUnknownSync(Requested)(found.body);
};

/** The refusal of a request, as the route writes it. */
export const refusal = (refused: string, more: object = {}) => ({ records: [], refused, ...more });

/**
 * Sends `request` and stops it for good while GitHub has the token's mint (`grant`) or the write itself (`write`) and no reply has come back.
 */
export const interrupted = (
  setup: World.World,
  request: World.RequestInput,
  at: "grant" | "write",
): Effect.Effect<World.Run> =>
  Effect.gen(function* () {
    const stalled = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    return yield* World.within(
      { ...setup, mapClient: stallAt(at, stalled, Deferred.await(release)) },
      () =>
        Effect.gen(function* () {
          const asking = yield* Effect.forkChild(World.requestIn(request));
          yield* Effect.raceFirst(Deferred.await(stalled), Effect.asVoid(Fiber.await(asking)));
          const stopping = yield* Effect.forkChild(Fiber.interrupt(asking), {
            startImmediately: true,
          });
          // A mint in flight is waited for, so its token can be revoked: the reply comes only once the ask is told to stop.
          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(stopping);
        }),
      () => Effect.succeed({ status: 0, headers: [], body: "", failures: [] }),
    );
  });

/** Holds the reply of the token's mint or of a write until `release`, telling `stalled` that GitHub has the request. */
export const stallAt = (
  at: "grant" | "write",
  stalled: Deferred.Deferred<void>,
  release: Effect.Effect<unknown>,
): ((inner: HttpClient.HttpClient) => HttpClient.HttpClient) =>
  HttpClient.transform((reply, request) => {
    const path = new URL(request.url).pathname;
    const mint = path.endsWith("/access_tokens");
    const write = path.startsWith("/repos/") && request.method !== "GET";
    return (at === "grant" ? mint : write)
      ? Effect.tap(reply, () => Effect.andThen(Deferred.succeed(stalled, undefined), release))
      : reply;
  });
