// PullsRest.layer: the PullRequests service as the sev script uses it, with `all` read from
// GitHub's REST list of pull requests through Rest, so `fix` and `close` run in a cloud session
// (`gh pr list` asks GraphQL, which the cloud refuses). The sev script reads only `all`; every
// other method is the lead's PullRequestsGh as it is, and the sev script never calls one.
// Today's lead tooling; it is not product.
import { Array as Arr, Effect, Layer, Schema } from "effect";
import type { ChildProcessSpawner } from "effect/process";
import { type PullRequest, PullRequests, PullRequestsError } from "../../lead/scripts/pr/PullRequests.ts";
import * as PullRequestsGh from "../../lead/scripts/pr/PullRequestsGh.ts";
import * as Rest from "./Rest.ts";

/** One row of GitHub's REST list of pull requests: only the fields the sev script reads. */
const Listed = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      number: Schema.Finite,
      state: Schema.Literals(["open", "closed"]),
      draft: Schema.optional(Schema.Boolean),
      merged_at: Schema.NullOr(Schema.String),
      head: Schema.Struct({ ref: Schema.String, sha: Schema.String }),
    }),
  ),
);

/** One page of GitHub's REST list, as `PullRequest`s. REST has no merged state: a closed one with a merge time merged. */
export const pullsIn = (body: string): Effect.Effect<ReadonlyArray<PullRequest>, Schema.SchemaError> =>
  Effect.map(Schema.decodeEffect(Listed)(body), (rows) =>
    Arr.map(rows, (r): PullRequest => ({
      number: r.number,
      head: r.head.ref,
      oid: r.head.sha,
      state: r.state === "open" ? "OPEN" : r.merged_at === null ? "CLOSED" : "MERGED",
      draft: r.draft ?? false,
    })),
  );

/** The most pages `all` reads: 5,000 pull requests, the lead's own limit (`PullRequestsGh.LIMIT`). */
const MOST = PullRequestsGh.LIMIT / Rest.PAGE;

/** `repo` is `owner/name`; `cwd` is any folder gh may start in. */
export const layer = (
  repo: string,
  cwd: string,
): Layer.Layer<PullRequests, never, Rest.Rest | ChildProcessSpawner.ChildProcessSpawner> =>
  Layer.effect(
    PullRequests,
    Effect.gen(function* () {
      const rest = yield* Rest.Rest;
      const gh = yield* PullRequestsGh.make(repo, cwd);

      const all = Effect.gen(function* () {
        const bodies = yield* Rest.pages(`repos/${repo}/pulls?state=all`, MOST);

        return (yield* Effect.forEach(bodies, pullsIn, { concurrency: "unbounded" })).flat();
      }).pipe(
        Effect.provideService(Rest.Rest, rest),
        Effect.catchTags({
          RestError: (e) => Effect.fail(PullRequestsError.make({ reason: e.reason })),
          SchemaError: () =>
            Effect.fail(
              PullRequestsError.make({ reason: "GitHub listed the pull requests in a shape we do not read" }),
            ),
        }),
      );

      return PullRequests.of({ ...gh, all });
    }),
  );
