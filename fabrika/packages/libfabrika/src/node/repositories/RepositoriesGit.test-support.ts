// T878, fabrika/. The git fixture and reader RepositoriesGit.integration.test.ts and
// RepositoriesGit.identity.integration.test.ts share, moved out of RepositoriesGit.test.ts unchanged so each
// file stays under about 60 s on a CI leg. Each runs on the git layers of GitLaws (0535).
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";

import * as RepositoryOpenTest from "../settings/RepositoryOpenTest.ts";
import * as RepositoriesGit from "./RepositoriesGit.ts";

export const runs = { seed: 119120, numRuns: 200 };

// CI exhausted 60 s for L5 and both L2 properties. Allow 10 ms per real Git command,
// including scoped setup/cleanup, and count the longest generated tape of four moves.
// A fixture runs seven commands. A complete open of a clone that holds the advertised commit runs
// eight, and ten when it must fetch; L5 injects the URL lookup, leaving seven real commands per
// open. Failed opens stop at or before the tenth command. The budgets still count an open as the
// twelve commands it ran before 2908 (eleven in L5), on purpose: CI's box runs git about twice as
// slowly as a laptop, and the true counts would leave L1, L2 and L5 too little headroom there.
export const gitCommandBudget = 10;

class FixtureGitFailed extends Schema.TaggedError<
  FixtureGitFailed,
  { readonly brand: unique symbol }
>()("FixtureGitFailed", { message: Schema.String }) {}

export const git = Effect.fnUntraced(function* (cwd: string, args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  return yield* Effect.scoped(
    Effect.gen(function* () {
      const child = yield* spawner.spawn(
        ChildProcess.make("git", [...args], {
          cwd,
          extendEnv: true,
          env: {
            GIT_CONFIG_NOSYSTEM: "1",
            GIT_CONFIG_GLOBAL: "/dev/null",
            GIT_TERMINAL_PROMPT: "0",
            GIT_AUTHOR_NAME: "fixture",
            GIT_AUTHOR_EMAIL: "fixture@example.invalid",
            GIT_COMMITTER_NAME: "fixture",
            GIT_COMMITTER_EMAIL: "fixture@example.invalid",
          },
        }),
      );
      const [stdout, stderr, code] = yield* Effect.all(
        [
          Stream.mkString(Stream.decodeText(child.stdout)),
          Stream.mkString(Stream.decodeText(child.stderr)),
          child.exitCode,
        ],
        { concurrency: "unbounded" },
      );

      if (code !== 0) {
        return yield* FixtureGitFailed.make({
          message: `git ${Arr.join(args, " ")} exited ${code}: ${Str.trim(stderr)}`,
        });
      }

      return Str.trim(stdout);
    }),
  );
});

export const fixture = Effect.fnUntraced(function* (format: "sha1" | "sha256", branch: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "t878-git-" });
  yield* RepositoryOpenTest.isolateGit(root);

  const origin = path.join(root, "origin.git"),
    seed = path.join(root, "seed"),
    repo = path.join(root, "selected"),
    person = path.join(root, "person");

  yield* fs.makeDirectory(person);
  yield* git(root, [
    "init",
    "--bare",
    `--object-format=${format}`,
    `--initial-branch=${branch}`,
    origin,
  ]);
  yield* git(root, ["init", `--object-format=${format}`, `--initial-branch=${branch}`, seed]);
  yield* fs.makeDirectory(path.join(seed, ".fabrika"));
  yield* fs.writeFileString(
    path.join(seed, ".fabrika/fabrika.toml"),
    'fabrika-version = "0.0.0"\n',
  );
  yield* fs.writeFileString(path.join(seed, "source.txt"), "committed source");
  yield* git(seed, ["add", "."]);
  yield* git(seed, ["commit", "-m", "fixture"]);
  yield* git(seed, ["push", origin, branch]);
  yield* git(root, ["clone", origin, repo]);
  const commit = yield* git(repo, ["rev-parse", "HEAD"]);

  return { fs, path, root, origin, repo, person, branch, commit };
});

export const withReader = <A, E, R>(person: string, body: Effect.Effect<A, E, R>) =>
  body.pipe(Effect.provide(RepositoriesGit.layer({ person })));
