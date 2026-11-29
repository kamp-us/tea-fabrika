// PullRequestsGh.layer: the PullRequests service on `gh`, the one way the lead tooling reaches
// GitHub. Every call names the repo, so the checkout it runs in does not pick it.
//
// A cloud session's GitHub proxy refuses GraphQL (HTTP 403), and `gh pr ...` asks GraphQL, so the
// reads and writes a lane or the sev commander runs (`openOn`, `all`, `view`, `draft`, `edit`,
// `ready`, `arm`, `admin`) go through `gh api` REST. Two have no REST route on GitHub itself: marking
// ready and merge when ready. On a laptop they stay `gh pr ready` and the GraphQL mutation; in a
// cloud session (`cloud`) they take the proxy's own routes, `pulls/<n>/ccr/ready_for_review` and
// `pulls/<n>/ccr/auto_merge`. A cloud draft on a bot branch is the session's own REST draft, since
// the bot's key is on the laptop only. `merged`, `enqueue` and `queue` still ask GraphQL (`gh pr`
// and the merge queue, which has no REST route): no script calls them since land.ts went, and in a
// cloud session they fail with the proxy's refusal.
import { Effect, Layer, Option, Schema } from "effect";
import { ChildProcessSpawner } from "effect/process";
import { type Given, lastLine, run } from "./command.ts";
import {
  type Detail,
  type Merged,
  type PullRequest,
  PullRequests,
  PullRequestsError,
  type QueueEntry,
  type Text,
} from "./PullRequests.ts";

/** The most pull requests one `all` read takes; a repo with this many fails it, never cuts it. */
export const LIMIT = 5000;

/** One pull request as GitHub's REST API gives it: only the fields read here. */
const Row = Schema.Struct({
  number: Schema.Finite,
  state: Schema.Literals(["open", "closed"]),
  draft: Schema.optional(Schema.Boolean),
  merged_at: Schema.NullOr(Schema.String),
  head: Schema.Struct({ ref: Schema.String, sha: Schema.String }),
});

type Row = typeof Row.Type;

const Listed = Schema.fromJsonString(Schema.Array(Row));

/** REST has no merged state: a closed pull request with a merge time is the merged one. */
const restState = (r: Row): PullRequest["state"] =>
  r.state === "open" ? "OPEN" : r.merged_at === null ? "CLOSED" : "MERGED";

const fromRow = (r: Row): PullRequest => ({
  number: r.number,
  head: r.head.ref,
  oid: r.head.sha,
  state: restState(r),
  draft: r.draft ?? false,
});

/** One page of GitHub's REST list of pull requests, as `PullRequest`s. */
export const pullsIn = (body: string): Effect.Effect<ReadonlyArray<PullRequest>, Schema.SchemaError> =>
  Effect.map(Schema.decodeEffect(Listed)(body), (rows) => rows.map(fromRow));

/** GitHub's largest page. */
const PAGE = 100;

const MergedListed = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      number: Schema.Finite,
      body: Schema.String,
      mergeCommit: Schema.NullOr(Schema.Struct({ oid: Schema.String })),
      mergedAt: Schema.NullOr(Schema.String),
    }),
  ),
);

const Viewed = Schema.fromJsonString(
  Schema.Struct({
    ...Row.fields,
    base: Schema.Struct({ ref: Schema.String }),
    title: Schema.String,
    body: Schema.NullOr(Schema.String),
    merge_commit_sha: Schema.NullOr(Schema.String),
    mergeable: Schema.NullOr(Schema.Boolean),
  }),
);

/** One pull request read alone from GitHub's REST API, as a `Detail`. */
export const detailIn = (body: string): Effect.Effect<Detail, Schema.SchemaError> =>
  Effect.map(Schema.decodeEffect(Viewed)(body), (v) => ({
    ...fromRow(v),
    base: v.base.ref,
    title: v.title,
    body: v.body ?? "",
    // REST names a test merge commit while a pull request is open; only a merged one has its merge.
    mergeCommit: v.merged_at === null ? null : v.merge_commit_sha,
    mergeable: v.mergeable === null ? "UNKNOWN" : v.mergeable ? "MERGEABLE" : "CONFLICTING",
  }));

const Made = Schema.fromJsonString(
  Schema.Struct({ number: Schema.Finite, head: Schema.Struct({ sha: Schema.String }) }),
);

/**
 * The merge call that adds a pull request to the queue: a squash, pinned to the head that was
 * checked. It carries no `--admin`, no `--auto` and no other merge method (a pull request whose steps passed lands on green CI alone).
 */
export const mergeArgs = (repo: string, number: number, oid: string): ReadonlyArray<string> => [
  "pr",
  "merge",
  String(number),
  "-R",
  repo,
  "--squash",
  "--match-head-commit",
  oid,
];

/**
 * The admin merge (the lead admin-merges a docs-only pull request after checking it is not broken; a
 * sev0 is the owner's call, and it freezes CI and lands ready pull requests one at a time): a squash
 * pinned to the head that was checked, past the queue, over REST.
 */
export const adminArgs = (repo: string, number: number, oid: string): ReadonlyArray<string> => [
  "api",
  "-X",
  "PUT",
  `repos/${repo}/pulls/${number}/merge`,
  "-f",
  "merge_method=squash",
  "-f",
  `sha=${oid}`,
];

/**
 * Merge when ready, as the lead turns it on (the lead turns on merge when ready once the steps passed, and GitHub queues it on green): a squash, and `expectedHeadOid` pins it to the
 * head that was checked, so a push after the check leaves it off.
 */
export const ARM = `mutation($id: ID!, $oid: GitObjectID!) {
  enablePullRequestAutoMerge(input: {pullRequestId: $id, mergeMethod: SQUASH, expectedHeadOid: $oid}) {
    clientMutationId
  }
}`;

/** The merge queue for main: each entry's pull request and state, first in line first. `mergeQueue` is null where main has none. */
const QUEUE = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    mergeQueue(branch: "main") {
      entries(first: 100) {
        nodes { state pullRequest { number } }
      }
    }
  }
}`;

const Queued = Schema.fromJsonString(
  Schema.Struct({
    data: Schema.Struct({
      repository: Schema.Struct({
        mergeQueue: Schema.NullOr(
          Schema.Struct({
            entries: Schema.Struct({
              nodes: Schema.Array(
                Schema.Struct({ state: Schema.String, pullRequest: Schema.Struct({ number: Schema.Finite }) }),
              ),
            }),
          }),
        ),
      }),
    }),
  }),
);

/** `owner/name` from an origin URL GitHub serves, https or ssh; `null` for any other. */
export const repoFromUrl = (url: string): string | null =>
  /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(
    url.trim(),
  )?.[1] ?? null;

/**
 * `repo` is `owner/name`; `cwd` is any folder gh may start in; `cloud` is true in a cloud session
 * (`CLAUDE_CODE_REMOTE=true`), whose proxy refuses GraphQL and has the `ccr` routes.
 */
export const make = (
  repo: string,
  cwd: string,
  cloud = false,
): Effect.Effect<PullRequests["Service"], never, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    /** One gh call; any exit but 0 fails it with gh's own last line. */
    const gh = Effect.fn("PullRequestsGh.gh")(
      function* (args: ReadonlyArray<string>, given?: Given) {
        const ran = yield* run("gh", args, cwd, given);

        if (ran.code !== 0) {
          return yield* PullRequestsError.make({
            reason: `gh ${args.slice(0, 2).join(" ")} exited ${ran.code}: ${lastLine(ran)}`,
          });
        }

        return ran.out;
      },
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.catchTag("PlatformError", (e) =>
        Effect.fail(PullRequestsError.make({ reason: `gh could not start: ${e.message}` })),
      ),
    );

    /**
     * Every pull request of a REST list `query` (after `pulls?`), a page of 100 at a time until a short
     * page, at most `most` pages. Pages by hand, since `gh api --paginate` can stop after the first.
     */
    const list = Effect.fn("PullRequestsGh.list")(function* (query: string, most: number) {
      const prs: Array<PullRequest> = [];

      for (let page = 1; page <= most; page += 1) {
        const out = yield* gh(["api", `repos/${repo}/pulls?${query}&per_page=${PAGE}&page=${page}`]);

        const rows = yield* pullsIn(out).pipe(
          Effect.mapError(() =>
            PullRequestsError.make({ reason: "GitHub listed pull requests in a shape we do not read" }),
          ),
        );

        prs.push(...rows);

        if (rows.length < PAGE) {
          return prs;
        }
      }

      return yield* PullRequestsError.make({
        reason: `${most * PAGE} or more pull requests: one read cannot hold all`,
      });
    });

    const owner = repo.split("/")[0] ?? "";

    const openOn = (branch: string) =>
      Effect.map(list(`head=${encodeURIComponent(`${owner}:${branch}`)}&state=open`, 1), (prs) =>
        Option.fromNullishOr(prs.find((pr) => pr.head === branch)),
      );

    const all = list("state=all", LIMIT / PAGE);

    // One search call, most recently updated first: the `scan` the caller asks for, in GitHub's update order. A
    // row with no merge commit or no merge time is left out: GitHub gives both to every merged pull request.
    const merged = Effect.fn("PullRequestsGh.merged")(function* (scan: number) {
      const out = yield* gh([
        "pr",
        "list",
        "-R",
        repo,
        "--state",
        "merged",
        "--base",
        "main",
        "--search",
        "sort:updated-desc",
        "--limit",
        String(scan),
        "--json",
        "number,body,mergeCommit,mergedAt",
      ]);

      const rows = yield* Schema.decodeEffect(MergedListed)(out.trim() || "[]").pipe(
        Effect.mapError(() => PullRequestsError.make({ reason: "gh pr list answered a shape we do not read" })),
      );

      return rows.flatMap((row): ReadonlyArray<Merged> =>
        row.mergeCommit === null || row.mergedAt === null
          ? []
          : [{ number: row.number, body: row.body, mergeCommit: row.mergeCommit.oid, mergedAt: row.mergedAt }],
      );
    });

    const draft = Effect.fn("PullRequestsGh.draft")(
      function* (branch: string, text: Text, head: string) {
        let out;

        if (branch.startsWith("fabrikalfa/") && !cloud) {
          const ran = yield* run(
            "node",
            [`${import.meta.dirname}/../botpush.mjs`, "--draft", repo, branch, head],
            cwd,
            {
              stdin: JSON.stringify(text),
            },
          );

          if (ran.code !== 0) {
            return yield* PullRequestsError.make({ reason: `bot draft exited ${ran.code}: ${lastLine(ran)}` });
          }

          out = ran.out;
        } else {
          const made = yield* gh([
            "api",
            "-X",
            "POST",
            `repos/${repo}/pulls`,
            "-f",
            `title=${text.title}`,
            "-f",
            `head=${branch}`,
            "-f",
            "base=main",
            "-f",
            `body=${text.body}`,
            "-F",
            "draft=true",
          ]);

          const read = yield* Schema.decodeEffect(Made)(made).pipe(
            Effect.mapError(() =>
              PullRequestsError.make({ reason: "GitHub answered the draft in a shape we do not read" }),
            ),
          );

          if (read.head.sha !== head) {
            return yield* PullRequestsError.make({
              reason: `draft ${read.number} holds ${read.head.sha}, not the pushed head ${head}`,
            });
          }

          return read.number;
        }

        const number = Number(/\/pull\/(\d+)/.exec(out)?.[1]);

        if (!Number.isInteger(number)) {
          return yield* PullRequestsError.make({ reason: "draft publication named no pull request" });
        }

        return number;
      },
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.catchTag("PlatformError", () =>
        Effect.fail(PullRequestsError.make({ reason: "bot draft could not start" })),
      ),
    );

    const edit = (number: number, text: Text) =>
      Effect.asVoid(
        gh([
          "api",
          "-X",
          "PATCH",
          `repos/${repo}/pulls/${number}`,
          "-f",
          `title=${text.title}`,
          "-f",
          `body=${text.body}`,
        ]),
      );

    const ready = (number: number) =>
      Effect.asVoid(
        gh(
          cloud
            ? ["api", "-X", "POST", `repos/${repo}/pulls/${number}/ccr/ready_for_review`]
            : ["pr", "ready", String(number), "-R", repo],
        ),
      );

    const view = Effect.fn("PullRequestsGh.view")(function* (number: number) {
      const out = yield* gh(["api", `repos/${repo}/pulls/${number}`]);

      return yield* detailIn(out).pipe(
        Effect.mapError(() =>
          PullRequestsError.make({ reason: "GitHub answered the pull request in a shape we do not read" }),
        ),
      );
    });

    const enqueue = (number: number, oid: string) => Effect.asVoid(gh(mergeArgs(repo, number, oid)));

    // REST, paged: the issues list holds pull requests too, which carry a `pull_request` key.
    const openIssues = Effect.fn("PullRequestsGh.openIssues")(function* () {
      const out = yield* gh([
        "api",
        "--paginate",
        `repos/${repo}/issues?state=open&per_page=100`,
        "--jq",
        '.[] | select(has("pull_request") | not) | .number',
      ]);

      return out
        .split("\n")
        .filter((row) => row !== "")
        .map(Number);
    });

    // REST, paged: `gh pr view --json files` stops at 100 files.
    const files = Effect.fn("PullRequestsGh.files")(function* (number: number) {
      const out = yield* gh(["api", "--paginate", `repos/${repo}/pulls/${number}/files`, "--jq", ".[].filename"]);

      return out.split("\n").filter((path) => path !== "");
    });

    const arm = Effect.fn("PullRequestsGh.arm")(function* (number: number, oid: string) {
      if (cloud) {
        // The proxy's route pins no head, so the head is read back after, and a moved head turns it off again.
        yield* gh(["api", "-X", "PUT", `repos/${repo}/pulls/${number}/ccr/auto_merge`, "-f", "merge_method=squash"]);
        const now = yield* view(number);

        if (now.oid !== oid) {
          yield* gh(["api", "-X", "DELETE", `repos/${repo}/pulls/${number}/ccr/auto_merge`]);

          return yield* PullRequestsError.make({
            reason: `pull request ${number} moved to ${now.oid} after the check at ${oid}; merge when ready is off again`,
          });
        }

        return;
      }

      const id = (yield* gh(["pr", "view", String(number), "-R", repo, "--json", "id", "--jq", ".id"])).trim();

      if (id === "") {
        return yield* PullRequestsError.make({ reason: `gh pr view named no node id for pull request ${number}` });
      }

      yield* gh(["api", "graphql", "-f", `query=${ARM}`, "-f", `id=${id}`, "-f", `oid=${oid}`]);
    });

    const queue = Effect.fn("PullRequestsGh.queue")(function* () {
      const [owner = "", name = ""] = repo.split("/");
      const out = yield* gh(["api", "graphql", "-f", `query=${QUEUE}`, "-F", `owner=${owner}`, "-F", `name=${name}`]);

      const read = yield* Schema.decodeEffect(Queued)(out).pipe(
        Effect.mapError(() => PullRequestsError.make({ reason: "gh api graphql answered a shape we do not read" })),
      );

      return (read.data.repository.mergeQueue?.entries.nodes ?? []).map((n): QueueEntry => ({
        number: n.pullRequest.number,
        state: n.state,
      }));
    });

    const admin = (number: number, oid: string) => Effect.asVoid(gh(adminArgs(repo, number, oid)));

    return PullRequests.of({
      openOn,
      all,
      merged,
      draft,
      edit,
      ready,
      view,
      enqueue,
      queue: queue(),
      openIssues: openIssues(),
      files,
      arm,
      admin,
    });
  });

/** The service as a layer. */
export const layer = (
  repo: string,
  cwd: string,
  cloud = false,
): Layer.Layer<PullRequests, never, ChildProcessSpawner.ChildProcessSpawner> =>
  Layer.effect(PullRequests, make(repo, cwd, cloud));
