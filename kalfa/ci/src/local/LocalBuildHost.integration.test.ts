import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { CommitId } from "@kalfa/git/CommitId";
import { Repository } from "@kalfa/git/Repository";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import * as TestDatabase from "@kalfa/quality/vitest/TestDatabase";
import {
  Duration,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Predicate,
  Schedule,
  Stream,
} from "effect";
import { ChildProcess } from "effect/process";

import { buildFor, JobName, RequestId } from "../Build.ts";
import { BuildHost } from "../BuildHost.ts";
import { Start } from "../Slots.ts";
import * as Local from "./index.ts";
import { processRunner } from "./ProcessRunner.test-support.ts";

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
      const work = new Start({
        build,
        commit: CommitId.make(first),
        jobs: [JobName.make("job")],
      });
      const read = Local.Builds.use(({ read }) => Effect.map(read(work), Option.getOrThrow)).pipe(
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

it.live(
  "O8 scenario: a loud job and a job that leaves a child behind both end with their own exit",
  () =>
    Effect.gen(function* () {
      const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const git = (...args: string[]) =>
        execFileSync(
          "git",
          ["-c", "user.name=test", "-c", "user.email=test@example.invalid", ...args],
          {
            cwd: root,
            encoding: "utf8",
          },
        ).trim();
      git("init", "--quiet");
      git("commit", "--quiet", "--allow-empty", "-m", "first");
      const commit = CommitId.make(git("rev-parse", "HEAD"));
      const jobs = [JobName.make("loud"), JobName.make("leave")] as const;
      const options = {
        database: fromNodeSqlite(yield* TestDatabase.open(`${root}/db`, { wait: "5 seconds" })),
        poll: Duration.millis(20),
      };
      yield* Local.serve({
        ...options,
        commands: new Map(
          jobs.map((job) => [
            job,
            [process.execPath, `${import.meta.dirname}/process.test-support.ts`, job] as const,
          ]),
        ),
        logBytes: 100,
        logWait: Duration.millis(500),
        retry: Duration.seconds(30),
      }).pipe(Effect.provide(processRunner(`${root}/.git`)), Effect.forkScoped);
      const build = buildFor(RequestId.make("loud"));
      const saved = yield* Effect.gen(function* () {
        yield* BuildHost.use((host) => host.start(build, commit, jobs));
        const { read } = yield* Local.Builds;
        return yield* Effect.repeat(
          read(new Start({ build, commit, jobs })).pipe(Effect.map(Option.getOrThrow)),
          {
            until: ({ state }) => Predicate.isTagged(state, "HostEnded"),
            schedule: Schedule.spaced("20 millis"),
          },
        );
      }).pipe(
        Effect.provide(Local.layer(options).pipe(Layer.provide(Layer.mock(Repository, {})))),
        // Well before the child that holds the pipes exits.
        Effect.timeout("20 seconds"),
      );
      expect(saved.outcomes).toEqual({
        loud: { _tag: "Exited", code: 5 },
        leave: { _tag: "Exited", code: 0 },
      });
      // The two outputs are separate pipes, so only the size of the loud end is certain.
      expect(saved.logs?.[jobs[0]]).toHaveLength(100);
      expect(saved.logs?.[jobs[1]]).toBe("the end\n");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

/** Longer than one more try of the host, whose connection waits 5 seconds for a held file. */
const ANOTHER_TRY = "7 seconds";

// Plants: let a read or write of a held file fail at once; try again only in the loop; say every try; never forget what was said.
it.live(
  "a build host whose file another process holds at its start, during a job and between builds lives, saves each result once and says each hold once",
  () =>
    Effect.gen(function* () {
      const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const repo = `${root}/repo`;
      mkdirSync(repo);
      const git = (...args: string[]) =>
        execFileSync(
          "git",
          ["-c", "user.name=test", "-c", "user.email=test@example.invalid", ...args],
          { cwd: repo, encoding: "utf8" },
        ).trim();
      git("init", "--quiet");
      writeFileSync(`${repo}/tracked`, "original");
      git("add", "tracked");
      git("commit", "--quiet", "-m", "original");
      const commit = CommitId.make(git("rev-parse", "HEAD"));

      const holder = yield* Effect.acquireRelease(
        Effect.sync(() => new DatabaseSync(`${root}/db`, { timeout: 5000 })),
        (db) => Effect.sync(() => db.close()),
      );
      const hold = Effect.sync(() => holder.exec("BEGIN EXCLUSIVE"));
      const free = Effect.sync(() => holder.exec("COMMIT"));

      yield* hold;
      const host = yield* ChildProcess.make(
        process.execPath,
        [`${import.meta.dirname}/process.test-support.ts`, "host", root],
        { stdin: "ignore", stdout: "pipe", stderr: "inherit" },
      );
      const line = `The build host waits: another process holds its file ${root}/db. It goes on by itself once the file is free.`;
      let said = "";
      const reading = yield* Stream.decodeText(host.stdout).pipe(
        Stream.runForEach((text) => Effect.sync(() => (said += text))),
        Effect.forkScoped,
      );
      const lines = () => said.split(line).length - 1;
      /** A hold ends by what the host says, never by the time: how long the host takes to start or to try is the machine's. */
      const saysItWaits = Effect.fnUntraced(
        function* (hold: number) {
          while (lines() < hold) {
            expect(yield* host.isRunning, "the build host lives").toBe(true);
            yield* Effect.sleep("20 millis");
          }
          expect(yield* host.isRunning, "the build host lives").toBe(true);
          expect(lines(), "once for each hold").toBe(hold);
        },
        (wait, hold) =>
          Effect.timeoutOrElse(wait, {
            duration: "30 seconds",
            orElse: () =>
              Effect.die(new Error(`the host never said that it waits in hold ${hold}`)),
          }),
      );
      yield* saysItWaits(1);
      yield* free;

      const database = fromNodeSqlite(
        yield* TestDatabase.open(`${root}/db`, { wait: "5 seconds" }),
      );
      const jobs = [JobName.make("first"), JobName.make("second")] as const;
      const layer = Local.layer({ database, poll: Duration.millis(20) }).pipe(
        Layer.provide(Layer.mock(Repository, {})),
      );
      const start = (name: string) =>
        BuildHost.use((builds) => builds.start(buildFor(RequestId.make(name)), commit, jobs)).pipe(
          Effect.provide(layer),
        );
      const ended = (name: string) =>
        Local.Builds.use(({ read }) =>
          Effect.repeat(
            read(new Start({ build: buildFor(RequestId.make(name)), commit, jobs })).pipe(
              Effect.map(Option.getOrThrow),
            ),
            {
              until: ({ state }) => Predicate.isTagged(state, "HostEnded"),
              schedule: Schedule.spaced("20 millis"),
            },
          ),
        ).pipe(Effect.provide(layer), Effect.timeout("20 seconds"));
      const passed = {
        actual: commit,
        outcomes: { first: { _tag: "Exited", code: 7 }, second: { _tag: "Exited", code: 0 } },
        state: { _tag: "HostEnded", jobs: { first: "failed", second: "passed" } },
      };

      yield* start("during");
      while (!existsSync(`${root}/ready`)) {
        expect(yield* host.isRunning).toBe(true);
        yield* Effect.sleep("20 millis");
      }
      yield* hold;
      // The first job exits while the file is held.
      writeFileSync(`${root}/release`, "");
      yield* saysItWaits(2);
      yield* Effect.sleep(ANOTHER_TRY);
      yield* saysItWaits(2);
      yield* free;
      expect(yield* ended("during")).toMatchObject(passed);

      yield* hold;
      yield* saysItWaits(3);
      yield* free;
      yield* start("after");
      expect(yield* ended("after")).toMatchObject(passed);

      writeFileSync(`${root}/stop`, "");
      expect(yield* host.exitCode).toBe(0);
      expect(readFileSync(`${root}/observed`, "utf8").match(/^\w+/gm)).toEqual([
        "first",
        "second",
        "first",
        "second",
      ]);
      yield* Fiber.join(reading);
      expect(lines(), "once for each hold").toBe(3);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
