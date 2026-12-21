// W1 (ticket 1948): what `GitHub.watch` takes and gives, checked by the compiler. The declarations are fixed: generated values
// add nothing to what tsc reads. The run-time laws are in Watch.test.ts and GitHubLive.watch.test.ts.
import { expectTypeOf, it } from "@effect/vitest";
import { type Option, Redacted, Schema, type Stream } from "effect";

import {
  CancelRun,
  CancelRunUnread,
  GetRepo,
  type Shouter,
  ShoutedRuns,
  Zen,
  ZenUnread,
} from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { ReadNode } from "./GitHubGraphQL.test-support.ts";

const contributors = GitHub.route("GET /repos/{owner}/{repo}/contributors", {
  success: Schema.Array(Schema.Struct({ login: Schema.String })),
  bodiless: [204],
});

type Failures = GitHub.GitHubError | GitHub.RateLimited;
type TwoNames = GitHub.Route<
  "GET /zen" | "GET /octocat",
  never,
  Schema.Struct<Record<never, never>>,
  never
>;

// W1. Plants: drop the GET branch from `Check.Watchable`, and the write and mixed lines compile; drop its no-success branch, and
// the unread line compiles; drop its one-name branch, and the widened and two-name lines compile; give `Services<Op>` as `never`,
// and the shouted line's type is wrong; type `options` as `CallOptions<Op> & WatchOptions`, and the token line compiles.
const watchType = (
  either: boolean,
  widened: GitHub.AnyRoute,
  wideInput: GitHub.Input<GitHub.AnyRoute>,
  twoNames: TwoNames,
) => {
  const params = { owner: "o", repo: "r" };
  const repo = GitHub.watch(GetRepo, { params });
  const shouted = GitHub.watch(
    ShoutedRuns,
    { params: { ...params, ref: "main" }, query: { per_page: 1, check_name: "n" } },
    { every: "1 second" },
  );
  const text = GitHub.watch(Zen, {});
  const optional = GitHub.watch(contributors, { params });

  expectTypeOf(repo).toEqualTypeOf<
    Stream.Stream<GitHub.Success<typeof GetRepo>, Failures, GitHub.GitHub>
  >();
  expectTypeOf(shouted).toEqualTypeOf<
    Stream.Stream<GitHub.Success<typeof ShoutedRuns>, Failures, GitHub.GitHub | Shouter>
  >();
  expectTypeOf(text).toEqualTypeOf<Stream.Stream<string, Failures, GitHub.GitHub>>();
  expectTypeOf(optional).toEqualTypeOf<
    Stream.Stream<Option.Option<ReadonlyArray<{ readonly login: string }>>, Failures, GitHub.GitHub>
  >();

  // The input is exactly `call`'s for the same route.
  const input: GitHub.Input<typeof GetRepo> = { params };
  const same = GitHub.watch(GetRepo, input);

  // @ts-expect-error the required path parameter is missing
  const wrong = GitHub.watch(GetRepo, { params: { owner: "o" } });
  // @ts-expect-error repeating this POST would repeat a write, though it declares an answer
  const write = GitHub.watch(CancelRun, { params: { ...params, run_id: 1 } });
  // @ts-expect-error a POST with no answer either
  const unreadWrite = GitHub.watch(CancelRunUnread, { params: { ...params, run_id: 1 } });
  // @ts-expect-error the GET cannot carry the POST through the check
  const mixed = GitHub.watch(either ? GetRepo : CancelRun, { params });
  // @ts-expect-error the route has been widened
  const wide = GitHub.watch(widened, wideInput);
  // @ts-expect-error a declaration typed over several route names is not one route, even for two GETs
  const two = GitHub.watch(twoNames, {});
  // @ts-expect-error a GET with no declared success gives `void` each time, so it can never show a change
  const unread = GitHub.watch(ZenUnread, {});
  // @ts-expect-error a GraphQL query is a POST, never remembered, so it is not watched
  const graph = GitHub.watch(ReadNode, { id: "n" });
  // @ts-expect-error a watch does not take a per-call token
  const token = GitHub.watch(GetRepo, { params }, { every: "1 second", token: Redacted.make("t") });

  expectTypeOf([
    same,
    wrong,
    write,
    unreadWrite,
    mixed,
    wide,
    two,
    unread,
    graph,
    token,
  ]).toBeArray();
};

it("W1 type: watch takes one GET with a declared answer and call's input, and gives its success, call's failures and the Schemas' services", () => {
  // type: tsc checks the body; the run only holds the function.
  expectTypeOf(watchType).toBeFunction();
});
