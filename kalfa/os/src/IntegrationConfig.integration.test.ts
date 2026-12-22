import { fileURLToPath } from "node:url";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Path, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

// ticket 4115. The laws here start the command, the mini and the builds as processes, which no import reaches, so
// Vitest's changed-file filter would leave them out of a pull request and pass on nothing. A change to the config runs
// this file even with that filter on, since a Vitest config is one of its rerun triggers.

it.effect(
  "scenario: on a pull request that changes nothing, the integration config lists every integration file, and a run that finds none fails",
  () =>
    Effect.gen(function* () {
      // Plant: drop `changed: false`, and commit it: an uncommitted change to the config is itself a rerun trigger, so
      // every file would still be listed; or drop `passWithNoTests: false`.
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const vitest = fileURLToPath(
        new URL("vitest.mjs", import.meta.resolve("vitest/package.json")),
      );
      const run = Effect.fnUntraced(function* (args: readonly string[]) {
        const child = yield* spawner.spawn(
          ChildProcess.make(
            process.execPath,
            [vitest, ...args, "--config", "vitest.integration.config.ts"],
            {
              cwd: path.resolve(import.meta.dirname, ".."),
              extendEnv: true,
              env: {
                TURBO_SCM_BASE: "HEAD",
                KALFA_QUALITY_VITEST_DEPTH: undefined,
                VITEST: undefined,
                NO_COLOR: "1",
              },
            },
          ),
        );
        const [out, code] = yield* Effect.all(
          [child.stdout.pipe(Stream.decodeText(), Stream.runCollect), child.exitCode],
          { concurrency: "unbounded" },
        );
        return { out: out.join(""), code };
      }, Effect.scoped);
      const files = (yield* fs.readDirectory(import.meta.dirname))
        .filter((file) => file.endsWith(".integration.test.ts"))
        .map((file) => `src/${file}`);

      const listed = yield* run(["list", "--filesOnly"]);
      expect(listed.out.trim().split("\n").toSorted()).toEqual(files.toSorted());
      expect((yield* run(["run", "no-such-file", "--reporter=default"])).code).toBe(1);
    }).pipe(Effect.provide(NodeServices.layer)),
);
