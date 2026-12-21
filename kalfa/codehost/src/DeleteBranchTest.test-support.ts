import { expect, it } from "@effect/vitest";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Option, Result, type Scope } from "effect";

import { scene, worldFrom, type World } from "./CodeHost.test-support.ts";
import type * as CodeHost from "./CodeHost.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import { Write } from "./Write.ts";

export const depth = { arbitrary: { runs: runsFor({ fast: 5, full: 20 }) } };
export const target = (draw: World["scene"]) => {
  const { repository, shared: branch, other, settings } = worldFrom(draw);
  const expected = CommitId.make("a" + draw.hexes[0]);
  const moved = CommitId.make("b" + draw.hexes[1]);
  const near = Ref.BranchName.make(branch + "x");
  const write = Write.deleteBranch(repository, branch, expected);
  return { repository, branch, expected, other, near, moved, write, settings };
};

type Held = readonly [RepositoryPath, Ref.BranchName, CommitId];
export type Trouble = "none" | "refused" | "lost" | "applied";
interface Host {
  readonly writer: CodeHost.DeleteBranchWriter["Service"];
  readonly refs: Effect.Effect<readonly Held[]>;
}

export function deleteBranchSuite(
  host: (
    input: ReturnType<typeof target>,
    seed: readonly Held[],
    trouble: Trouble,
  ) => Effect.Effect<Host, never, Scope.Scope>,
) {
  it.effect.prop(
    "D4 only a matching branch is deleted",
    { scene },
    ({ scene }) =>
      Effect.gen(function* () {
        const t = target(scene);
        const { repository, branch, near, other, expected, moved, write } = t;
        const kept: Held[] = [
          [repository, near, expected],
          [other, branch, expected],
        ];
        for (const at of [undefined, moved, expected]) {
          const seed: Held[] = at ? [...kept, [repository, branch, at]] : kept;
          const h = yield* host(t, seed, "none");
          const result = yield* Effect.result(h.writer.write(write));
          if (at === expected) expect(result).toEqual(Result.succeed(undefined));
          else
            expect(Result.getFailure(result)).toMatchObject(
              Option.some({
                _tag: "RefMoved",
                ref: Ref.toRef(branch),
                at: Option.fromUndefinedOr(at),
              }),
            );
          expect(new Set(yield* h.refs)).toEqual(new Set(at === expected ? kept : seed));
        }
      }),
    depth,
  );

  it.effect.prop(
    "D6 refusal and lost replies stay distinct",
    { scene },
    ({ scene }) =>
      Effect.gen(function* () {
        const t = target(scene);
        const seed: Held[] = [[t.repository, t.branch, t.expected]];
        for (const trouble of ["refused", "lost", "applied"] as const) {
          const h = yield* host(t, seed, trouble);
          const failure = yield* Effect.flip(h.writer.write(t.write));
          expect(failure._tag).toBe(trouble === "refused" ? "HostRefused" : "WriteMayHaveApplied");
          expect(yield* h.refs).toEqual(trouble === "applied" ? [] : seed);
        }
      }),
    depth,
  );
}
