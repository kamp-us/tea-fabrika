// BranchesGit.layer: the Branches service on real git, in one checkout. It changes nothing but origin's remote-tracking refs.

import { String as Str, Effect, Layer } from "effect";
import { ChildProcessSpawner } from "effect/process";

import { Branches, BranchesError } from "./Branches.ts";
import { lastLine, run } from "./command.ts";

export const layer = (dir: string): Layer.Layer<Branches, never, ChildProcessSpawner.ChildProcessSpawner> =>
  Layer.effect(
    Branches,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

      /** One git call; exit codes other than those `ok` names fail it. */
      const call = Effect.fn("BranchesGit.git")(
        function* (args: ReadonlyArray<string>, ok: ReadonlyArray<number>) {
          const ran = yield* run("git", ["-C", dir, ...args], dir);

          if (!ok.includes(ran.code)) {
            return yield* BranchesError.make({
              command: args[0] ?? "",
              reason: `exited ${ran.code}: ${lastLine(ran)}`,
            });
          }

          return ran;
        },
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        (effect, args) =>
          Effect.catchTag(effect, "PlatformError", (e) =>
            Effect.fail(BranchesError.make({ command: args[0] ?? "", reason: e.message })),
          ),
      );

      const git = (args: ReadonlyArray<string>, ok: ReadonlyArray<number> = [0]) => call(args, ok);

      const behind = (tip: string) =>
        Effect.map(git(["rev-list", "--count", `${tip}..origin/main`]), (ran) => Number(Str.trim(ran.out)));

      return Branches.of({
        refresh: Effect.asVoid(git(["fetch", "-q", "--prune", "origin"])),
        behind,
      });
    }),
  );
