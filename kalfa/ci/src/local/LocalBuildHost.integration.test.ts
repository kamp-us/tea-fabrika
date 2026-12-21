import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Repository } from "@kalfa/git/Repository";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import * as TestDatabase from "@kampus/vitest/TestDatabase";
import { Duration, Effect, FileSystem, Layer, Option, Predicate } from "effect";
import { ChildProcess } from "effect/process";

import { buildFor, RequestId } from "../Build.ts";
import * as Local from "./index.ts";

it.live(
  "L5 scenario: the original commit and both exits survive a branch move and client exit",
  () =>
    Effect.gen(function* () {
      const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const repo = `${root}/repo`;
      mkdirSync(repo);
      const git = (...args: string[]) =>
        execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
      git("init", "--quiet");
      const commit = (text: string) => {
        writeFileSync(`${repo}/tracked`, text);
        git("add", "tracked");
        git(
          "-c",
          "user.name=test",
          "-c",
          "user.email=test@example.invalid",
          "commit",
          "--quiet",
          "-m",
          text,
        );
        return git("rev-parse", "HEAD");
      };
      const first = commit("original");
      const start = (role: string) =>
        ChildProcess.make(
          process.execPath,
          [`${import.meta.dirname}/process.test-support.ts`, role, root, first],
          { stdin: "ignore", stdout: "ignore", stderr: "inherit" },
        );
      const host = yield* start("host");
      const client = yield* start("client");
      while (!existsSync(`${root}/ready`)) {
        expect(yield* host.isRunning).toBe(true);
        expect(yield* client.isRunning).toBe(true);
        yield* Effect.sleep("20 millis");
      }
      expect(commit("next")).not.toBe(first);
      writeFileSync(`${root}/leave`, "");
      expect(yield* client.exitCode).toBe(0);
      writeFileSync(`${root}/release`, "");
      const database = fromNodeSqlite(
        yield* TestDatabase.open(`${root}/db`, { wait: "5 seconds" }),
      );
      const build = buildFor(RequestId.make("original"));
      const read = Local.Builds.use(({ read }) => Effect.map(read(build), Option.getOrThrow)).pipe(
        Effect.provide(
          Local.layer({ database, poll: Duration.millis(20) }).pipe(
            Layer.provide(Layer.mock(Repository, {})),
          ),
        ),
      );
      let saved = yield* read;
      while (Predicate.isTagged(saved.state, "HostRunning")) {
        expect(yield* host.isRunning).toBe(true);
        yield* Effect.sleep("20 millis");
        saved = yield* read;
      }
      expect(saved).toMatchObject({
        request: { build, commit: first, jobs: ["first", "second"] },
        actual: first,
        outcomes: { first: { _tag: "Exited", code: 7 }, second: { _tag: "Exited", code: 0 } },
        state: { build, _tag: "HostEnded", jobs: { first: "failed", second: "passed" } },
      });
      expect(yield* (yield* start("client")).exitCode).toBe(0);
      expect(yield* read).toEqual(saved);
      writeFileSync(`${root}/stop`, "");
      expect(yield* host.exitCode).toBe(0);
      expect(readFileSync(`${root}/observed`, "utf8")).toBe(
        `first ${first} original true\nsecond ${first} original true\n`,
      );
      expect(readFileSync(`${repo}/tracked`, "utf8")).toBe("next");
      expect(git("worktree", "list", "--porcelain").match(/^worktree /gm)).toHaveLength(1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
