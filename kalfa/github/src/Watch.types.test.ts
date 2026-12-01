import { expectTypeOf, it } from "@effect/vitest";
import { type Option, Schema, type Stream } from "effect";
import { CancelRunUnread, GetRepo, type Shouter, ShoutedRuns, Zen, ZenUnread } from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";

const contributors = GitHub.route("GET /repos/{owner}/{repo}/contributors", {
  success: Schema.Array(Schema.Struct({ login: Schema.String })),
  bodiless: [204],
});

type Failures = GitHub.GitHubError | GitHub.RateLimited;
type TwoNames = GitHub.Route<"GET /zen" | "GET /octocat", never, Schema.Struct<Record<never, never>>, never>;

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
    {
      params: { ...params, ref: "main" },
      query: { per_page: 1, check_name: "n" },
    },
    { every: "1 second" },
  );
  const unread = GitHub.watch(ZenUnread, {});
  const text = GitHub.watch(Zen, {});
  const optional = GitHub.watch(contributors, { params });

  expectTypeOf(repo).toEqualTypeOf<Stream.Stream<GitHub.Success<typeof GetRepo>, Failures, GitHub.GitHub>>();
  expectTypeOf(shouted).toEqualTypeOf<
    Stream.Stream<GitHub.Success<typeof ShoutedRuns>, Failures, GitHub.GitHub | Shouter>
  >();
  expectTypeOf(unread).toEqualTypeOf<Stream.Stream<void, Failures, GitHub.GitHub>>();
  expectTypeOf(text).toEqualTypeOf<Stream.Stream<string, Failures, GitHub.GitHub>>();
  expectTypeOf(optional).toEqualTypeOf<
    Stream.Stream<Option.Option<ReadonlyArray<{ readonly login: string }>>, Failures, GitHub.GitHub>
  >();

  // @ts-expect-error the required path parameter is missing
  const wrong = GitHub.watch(GetRepo, { params: { owner: "o" } });
  // @ts-expect-error repeating this POST would repeat a write
  const write = GitHub.watch(CancelRunUnread, { params: { ...params, run_id: 1 } });
  // @ts-expect-error the GET cannot carry the POST through the check
  const mixed = GitHub.watch(either ? GetRepo : CancelRunUnread, { params });
  // @ts-expect-error the route has been widened
  const wide = GitHub.watch(widened, wideInput);
  // @ts-expect-error a declaration typed over several route names is not narrow, even for two GETs
  const two = GitHub.watch(twoNames, {});
  // @ts-expect-error a watch does not take a per-call token
  const token = GitHub.watch(GetRepo, { params }, { every: "1 second", token: undefined });

  expectTypeOf([wrong, write, mixed, wide, two, token]).toBeArray();
};

it("W1 type: watch takes a narrow GET and its exact input, success, errors and services, without a token option", () => {
  expectTypeOf(watchType).toBeFunction();
});
