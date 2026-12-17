// `History` and `kalfa records search` on real git (ticket 3667, .kalfa/quests/records-search-PLAN.md, law L12). A
// stand-in cannot say what real git prints for a rename with `--no-renames`, or for a path with a space and a non-ASCII
// letter under `-z`, so this file makes a repo in a temp folder and runs git. It writes to disk and starts git, so it
// runs only in CI's integration leg and on a cloud box.
// Plants: drop `--no-renames` (the renamed file's old path goes); drop `-z` (git quotes the odd path).
import { execFileSync } from "node:child_process";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Subcommand from "@kalfa/cli/Subcommand";
import * as TestDiagnostics from "@kalfa/diagnostics/TestDiagnostics";
import { ConfigProvider, Effect, FileSystem, Layer, Option, Path } from "effect";
import { Command } from "effect/cli";
import { TestConsole } from "effect/testing";

import { records } from "./cli.ts";
import { History } from "./History.ts";
import { Tracked } from "./Tracked.ts";

const ODD = "my ünlü file.md";

/** Runs git in `folder` with a fixed author and no system or user config. */
const git = (folder: string, ...args: ReadonlyArray<string>) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
    cwd: folder,
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
  });

it.live(
  "L12 scenario: on real git, a renamed file's old path and a deleted path with a space and a non-ASCII letter are deletions read back exactly, `search 0063` lists the old path, and a folder in no repo has no top",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const repo = yield* fs.makeTempDirectoryScoped({ prefix: "records-history-" });
      const outside = yield* fs.makeTempDirectoryScoped({ prefix: "records-outside-" });
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "records-home-" });

      yield* fs.makeDirectory(path.join(repo, ".kalfa", "notes"), { recursive: true });
      yield* fs.writeFileString(
        path.join(repo, ".kalfa", "kalfa.toml"),
        '[[records.kinds]]\nname = "notes"\npath = ".kalfa/notes/"\nprompt = "Notes."\n',
      );
      yield* fs.writeFileString(path.join(repo, ".kalfa", "notes", "0063-a.md"), "# A\n");
      yield* fs.writeFileString(path.join(repo, ODD), "# Odd\n");
      git(repo, "init", "-q");
      git(repo, "add", ".");
      git(repo, "commit", "-q", "-m", "first");
      git(repo, "mv", ".kalfa/notes/0063-a.md", ".kalfa/notes/3613-a.md");
      git(repo, "commit", "-q", "-m", "rename");
      git(repo, "rm", "-q", ODD);
      git(repo, "commit", "-q", "-m", "delete");

      const history = yield* History;
      const top = yield* history.top(path.join(repo, ".kalfa", "notes"));
      const real = yield* fs.realPath(repo);
      const deleted = yield* history.deleted(real);

      expect(top).toEqual(Option.some(real));
      expect(deleted.map((each) => each.path)).toEqual([ODD, ".kalfa/notes/0063-a.md"]);
      expect(yield* history.top(outside)).toEqual(Option.none());

      const printed = yield* Effect.gen(function* () {
        yield* Command.runWith(records, { version: "0.0.0" })(["search", "0063"]);

        return yield* TestConsole.logLines;
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            TestDiagnostics.layer,
            TestConsole.layer,
            Layer.succeed(Subcommand.Folders)({ root: real, here: real }),
            Layer.succeed(Tracked, { files: Effect.succeed([]) }),
            ConfigProvider.layer(ConfigProvider.fromUnknown({ KALFA_HOME: home, HOME: home })),
          ),
        ),
      );

      expect(printed.map(String)).toContain("[deleted records]");
      expect(printed.map(String).some((line) => line.startsWith(".kalfa/notes/0063-a.md\t"))).toBe(
        true,
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(History.layer.pipe(Layer.provideMerge(NodeServices.layer))),
    ),
);
