// What the delivery laws (CodeHostGitHub.deliveries.test.ts) share: deliveries built as `Webhook.verify` gives them, each class of
// delivery with the reads call 6 of the plan says it wakes, and webhook bodies as GitHub sends them, signed with a synthetic secret.
import { Effect, Layer, Redacted, Schema } from "effect";
import { Mac, SecureRandom } from "effect/crypto";

import type * as Read from "../Read.ts";
import type * as CodeHostGitHub from "./CodeHostGitHub.ts";

type Delivery = CodeHostGitHub.Delivery;

const named = (fullName: string) => ({ full_name: fullName });

/** One delivery of each event, as the app hands it on after `Webhook.verify`. */
export const deliver = {
  pullRequest: (id: string, repository: string, number: number): Delivery => ({
    id,
    _tag: "pull_request",
    payload: { repository: named(repository), pull_request: { number } },
  }),
  review: (id: string, repository: string, number: number): Delivery => ({
    id,
    _tag: "pull_request_review",
    payload: { repository: named(repository), pull_request: { number } },
  }),
  checkRun: (id: string, repository: string, sha: string): Delivery => ({
    id,
    _tag: "check_run",
    payload: { repository: named(repository), check_run: { head_sha: sha } },
  }),
  status: (id: string, repository: string, sha: string): Delivery => ({
    id,
    _tag: "status",
    payload: { repository: named(repository), sha },
  }),
  repository: (id: string, repository: string): Delivery => ({
    id,
    _tag: "repository",
    payload: { repository: named(repository) },
  }),
  ruleset: (id: string, repository?: string): Delivery => ({
    id,
    _tag: "repository_ruleset",
    payload: repository === undefined ? {} : { repository: named(repository) },
  }),
} as const;

/** Every kind of read. */
export const READ_NAMES: ReadonlyArray<Read.Name> = [
  "hostSettings",
  "changeRequest",
  "changeRequests",
  "reviews",
  "checks",
  "issue",
  "issues",
  "issueComments",
  "closingIssues",
];

/** A path with each letter's case turned: the same repository to GitHub, another path to Code hosting. */
export const caseTwin = (path: string): string =>
  [...path]
    .map((each) => (each === each.toLowerCase() ? each.toUpperCase() : each.toLowerCase()))
    .join("");

/** What the watched reads ask: one repository, one change request number in it, and one commit. */
export interface Asked {
  readonly repository: string;
  readonly number: number;
  readonly sha: string;
  /** Another repository, another number in the same one, and another commit of the same one. */
  readonly otherRepository: string;
  readonly otherNumber: number;
  readonly otherSha: string;
}

/** One class of delivery and the reads it wakes. */
export interface DeliveryClass {
  readonly label: string;
  readonly delivery: Delivery;
  readonly wakes: ReadonlySet<Read.Name>;
}

const none: ReadonlySet<Read.Name> = new Set();

/**
 * (b) For each of the six events, one delivery for each relation of its keys to the asked reads: exact, the repository differing only in
 * letter case, another number or another commit of the same repository, another repository; `repository_ruleset` with and without a
 * repository. Each wakes what the plan's call 6 says.
 */
export const classes = (
  asked: Asked,
  id: (label: string) => string,
): ReadonlyArray<DeliveryClass> => {
  const { repository: r, number: n, sha, otherRepository, otherNumber, otherSha } = asked;
  const twin = caseTwin(r);
  const lists: ReadonlySet<Read.Name> = new Set(["changeRequests", "closingIssues"]);
  const rows: ReadonlyArray<
    readonly [string, (label: string) => Delivery, ReadonlySet<Read.Name>]
  > = [
    [
      "pull_request exact",
      (l) => deliver.pullRequest(id(l), r, n),
      new Set(["changeRequest", ...lists]),
    ],
    ["pull_request case twin", (l) => deliver.pullRequest(id(l), twin, n), none],
    ["pull_request other number", (l) => deliver.pullRequest(id(l), r, otherNumber), lists],
    ["pull_request other repository", (l) => deliver.pullRequest(id(l), otherRepository, n), none],
    ["pull_request_review exact", (l) => deliver.review(id(l), r, n), new Set(["reviews"])],
    ["pull_request_review case twin", (l) => deliver.review(id(l), twin, n), none],
    ["pull_request_review other number", (l) => deliver.review(id(l), r, otherNumber), none],
    [
      "pull_request_review other repository",
      (l) => deliver.review(id(l), otherRepository, n),
      none,
    ],
    ["check_run exact", (l) => deliver.checkRun(id(l), r, sha), new Set(["checks"])],
    ["check_run case twin", (l) => deliver.checkRun(id(l), twin, sha), none],
    ["check_run other commit", (l) => deliver.checkRun(id(l), r, otherSha), none],
    ["check_run other repository", (l) => deliver.checkRun(id(l), otherRepository, sha), none],
    ["status exact", (l) => deliver.status(id(l), r, sha), new Set(["checks"])],
    ["status case twin", (l) => deliver.status(id(l), twin, sha), none],
    ["status other commit", (l) => deliver.status(id(l), r, otherSha), none],
    ["status other repository", (l) => deliver.status(id(l), otherRepository, sha), none],
    ["repository exact", (l) => deliver.repository(id(l), r), new Set(READ_NAMES)],
    ["repository case twin", (l) => deliver.repository(id(l), twin), none],
    ["repository other", (l) => deliver.repository(id(l), otherRepository), none],
    ["repository_ruleset of the repository", (l) => deliver.ruleset(id(l), r), none],
    ["repository_ruleset of an organization", (l) => deliver.ruleset(id(l)), none],
  ];
  return rows.map(([label, make, wakes]) => ({ label, delivery: make(label), wakes }));
};

// ---------------------------------------------------------------------------------------------------------
// Bodies as GitHub sends them, for D0
// ---------------------------------------------------------------------------------------------------------

/** The synthetic secret the bodies are signed with: never a real one. */
const SECRET = "t1971-synthetic-webhook-secret";
export const secret = Redacted.make(SECRET);
export const macLayer = Mac.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto));
const hex = Schema.encodeSync(Schema.Uint8ArrayFromHex);

/** The headers and bytes of one delivery GitHub sends, signed with the synthetic secret. */
export const signed = Effect.fnUntraced(function* (event: string, id: string, body: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(body));
  const mac = yield* Mac.Mac;
  const key = yield* Mac.key(Mac.hmacSha256, new TextEncoder().encode(SECRET));
  return {
    headers: {
      "X-Hub-Signature-256": `sha256=${hex(yield* mac.sign(key, bytes))}`,
      "X-GitHub-Event": event,
      "X-GitHub-Delivery": id,
    },
    body: bytes,
  };
});

/** One event's body as GitHub sends it, extra keys kept, and the delivery it decodes to. */
export interface Body {
  readonly event: string;
  readonly body: Record<string, unknown>;
  readonly decoded: Delivery["payload"];
  /** The same body with one matching key taken out, each named. */
  readonly without: ReadonlyArray<readonly [key: string, body: Record<string, unknown>]>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A copy of a JSON body with the key at `path` taken out. */
const dropped = (
  body: Record<string, unknown>,
  path: ReadonlyArray<string>,
): Record<string, unknown> => {
  const [head, ...rest] = path;
  if (head === undefined) return body;
  if (rest.length === 0)
    return Object.fromEntries(Object.entries(body).filter(([key]) => key !== head));
  const inner = body[head];
  return { ...body, [head]: isRecord(inner) ? dropped(inner, rest) : inner };
};

/** (b) Each of the six events as GitHub sends it, for a repository, a number and a commit. */
export const bodies = (repository: string, number: number, sha: string): ReadonlyArray<Body> => {
  const [owner = "", name = ""] = repository.split("/");
  const repo = {
    id: 1296269,
    node_id: "R_kgDOtest",
    name,
    full_name: repository,
    private: false,
    owner: { login: owner },
  };
  const sender = { login: "octocat", id: 1, type: "User" };
  const pull = {
    number,
    title: "a title",
    state: "open",
    draft: false,
    head: { sha, ref: "topic" },
  };
  const of = (
    event: string,
    body: Record<string, unknown>,
    decoded: Delivery["payload"],
    keys: ReadonlyArray<ReadonlyArray<string>>,
  ): Body => ({
    event,
    body,
    decoded,
    without: keys.map((path) => [path.join("."), dropped(body, path)] as const),
  });
  return [
    of(
      "pull_request",
      { action: "synchronize", number, pull_request: pull, repository: repo, sender },
      { repository: { full_name: repository }, pull_request: { number } },
      [
        ["repository", "full_name"],
        ["pull_request", "number"],
      ],
    ),
    of(
      "pull_request_review",
      {
        action: "submitted",
        review: { id: 80, state: "approved" },
        pull_request: pull,
        repository: repo,
        sender,
      },
      { repository: { full_name: repository }, pull_request: { number } },
      [
        ["repository", "full_name"],
        ["pull_request", "number"],
      ],
    ),
    of(
      "check_run",
      {
        action: "completed",
        check_run: {
          id: 4,
          head_sha: sha,
          status: "completed",
          conclusion: "success",
          name: "build",
        },
        repository: repo,
        sender,
      },
      { repository: { full_name: repository }, check_run: { head_sha: sha } },
      [
        ["repository", "full_name"],
        ["check_run", "head_sha"],
      ],
    ),
    of(
      "status",
      { id: 6, sha, state: "success", context: "ci", repository: repo, sender },
      { repository: { full_name: repository }, sha },
      [["repository", "full_name"], ["sha"]],
    ),
    of(
      "repository",
      { action: "edited", changes: { default_branch: { from: "main" } }, repository: repo, sender },
      { repository: { full_name: repository } },
      [["repository", "full_name"]],
    ),
    of(
      "repository_ruleset",
      {
        action: "edited",
        repository_ruleset: { id: 21, name: "main rules" },
        repository: repo,
        sender,
      },
      { repository: { full_name: repository } },
      [],
    ),
    of(
      "repository_ruleset",
      {
        action: "created",
        repository_ruleset: { id: 22, name: "org rules" },
        organization: { login: owner },
        sender,
      },
      {},
      [],
    ),
  ];
};
