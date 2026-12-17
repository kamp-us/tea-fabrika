// T1, the GitHub host's types: what `layer` gives and needs, what a `Repository` and a look-back are, and the route texts. They are checked by the compiler
// (`tsc`, and the root `typecheck`), not by a test run: each line below is an exact type the plan names, or a line the compiler must refuse. The helper holds
// the law's lines and takes its values as parameters, and its `it` only names it, so the file also runs under vitest by path.
import { expectTypeOf, it } from "@effect/vitest";
import type * as GitHub from "@kalfa/github";
import type { Layer } from "effect";

import type { BuildHost } from "../BuildHost.ts";
import * as GitHubBuildHost from "./GitHubBuildHost.ts";
import * as Routes from "./Routes.ts";
import type * as Settings from "./Settings.ts";

// T1. Plant: require `GitHubLive` (the live client's Layer) of the layer: the layer line fails; type `lookback` as `string`: the look-back line fails;
// drop the Repository's brand: its line fails.
const types = (settings: Settings.Values, repository: GitHubBuildHost.Repository) => {
  expectTypeOf(GitHubBuildHost.layer({ repository, settings })).toEqualTypeOf<
    Layer.Layer<BuildHost, never, GitHub.GitHub>
  >();

  expectTypeOf<{
    readonly owner: string;
    readonly name: string;
  }>().not.toExtend<GitHubBuildHost.Repository>();
  expectTypeOf<string>().not.toExtend<Settings.Values["lookback"]>();
  expectTypeOf<string>().not.toExtend<Settings.Values["workflow"]>();

  expectTypeOf(
    Routes.ListRuns.route,
  ).toEqualTypeOf<"GET /repos/{owner}/{repo}/actions/workflows/{workflow_id}/runs">();
  expectTypeOf(Routes.CreateRef.route).toEqualTypeOf<"POST /repos/{owner}/{repo}/git/refs">();
  expectTypeOf(
    Routes.ListAnnotations.route,
  ).toEqualTypeOf<"GET /repos/{owner}/{repo}/check-runs/{check_run_id}/annotations">();
};

it("T1 type: layer is a Layer of BuildHost that needs only a GitHub service and fails with nothing; a plain object is no Repository, a plain text no look-back or workflow; every route text is GitHub's", () => {
  // type: the compiler checks the lines of `types`; this names the law for the runner.
  expectTypeOf(types).toBeFunction();
});
