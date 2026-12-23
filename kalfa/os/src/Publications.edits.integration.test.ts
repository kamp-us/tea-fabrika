// A publish of an accepted edit over real Git: a change of about 5 MB, and an edit that Git really lost.
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { CommitId } from "@kalfa/git/CommitId";
import * as RealGit from "@kalfa/git/process";
import { Repository } from "@kalfa/git/Repository";
import * as GitSettings from "@kalfa/git/Settings";
import { Clock, Context, Effect, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";

import { world } from "./Publications.test-support.ts";

// The limits a project's local host runs with.
const settings = Schema.decodeUnknownSync(GitSettings.Settings)({
  limits: {
    commits: 100_000,
    refs: 100_000,
    bytes: 1_000_000,
    files: 100_000,
    diff: 100_000_000,
    blob: 10_000_000,
    time: "1 minute",
    remote: "10 minutes",
    kill: "5 seconds",
    stale: "1 day",
  },
  committer: { name: "local host", email: "host@local.invalid" },
});
const env = {
  PATH: process.env["PATH"],
  HOME: "/nonexistent",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "builder",
  GIT_AUTHOR_EMAIL: "builder@local.invalid",
  GIT_COMMITTER_NAME: "builder",
  GIT_COMMITTER_EMAIL: "builder@local.invalid",
};
const run = (cwd: string, ...args: readonly string[]) =>
  execFileSync("git", args, { cwd, env, encoding: "utf8", maxBuffer: 1e8, stdio: "pipe" }).trim();

const draw = {
  id: 1,
  word: 1,
  order: false,
  left: "l",
  right: "r",
  parts: ["p", "q"],
  bytes: [1],
  steps: [],
};

/** The project's repository with `files` in its first commit, and a builder's folder that was copied from it. */
const project = Effect.fnUntraced(function* (files: Readonly<Record<string, string>>) {
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => mkdtempSync(join(tmpdir(), "kalfa-edits-"))),
    (at) => Effect.sync(() => rmSync(at, { recursive: true, force: true })),
  );
  const own = join(dir, "own.git");
  const builder = join(dir, "builder");
  const put = (all: Readonly<Record<string, string | undefined>>, message: string) => {
    for (const [path, text] of Object.entries(all)) {
      const at = join(builder, path);
      mkdirSync(join(at, ".."), { recursive: true });
      if (text === undefined) rmSync(at);
      else writeFileSync(at, text);
    }
    run(builder, "add", "-A");
    run(builder, "commit", "-q", "-m", message);
    return CommitId.make(run(builder, "rev-parse", "HEAD"));
  };
  mkdirSync(builder);
  run(builder, "init", "-q", "-b", "main");
  const root = put(files, "base");
  run(dir, "clone", "-q", "--bare", builder, own);
  const git = Context.get(
    yield* Layer.build(
      RealGit.layer({ path: own, settings }).pipe(Layer.provide(NodeServices.layer)),
    ),
    Repository,
  );
  /** Brings the builder's commits here and removes its folder. No ref names them, unless `kept`. */
  const take = (last: CommitId, kept: boolean) => {
    run(own, "fetch", "-q", builder, "HEAD:refs/kalfa/edit");
    expect(run(own, "rev-parse", "refs/kalfa/edit")).toBe(last);
    if (!kept) run(own, "update-ref", "-d", "refs/kalfa/edit");
    rmSync(builder, { recursive: true });
  };
  return { own, root, put, take, w: yield* world(draw, { git, root }) };
});
const of = { job: "job", turn: "turn" };
const proposing = (commits: readonly CommitId[], base: CommitId) => ({
  _tag: "propose",
  ...of,
  target: "main",
  base,
  description: "",
  commits,
});

// Plant: send the files in the message.
it.effect(
  "N2 a change of 300 files and about 5 MB goes through whole, and its request stays under 1 KB",
  ({ annotate }) =>
    Effect.gen(function* () {
      // Text that packs badly, so its size is real: 16 KB a file.
      let seed = 4446;
      const text = (name: string) => {
        let made = name + "\n";
        while (made.length < 16_000) {
          seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
          made += seed.toString(36) + (seed % 7 ? " " : "\n");
        }
        return made;
      };
      const old = (n: number) => `src/part${n % 40}/file${n}.ts`;
      const base = Object.fromEntries(Array.from({ length: 1000 }, (_, n) => [old(n), "old " + n]));
      const { own, root, put, take, w } = yield* project({ ...base, "README.md": "read" });
      const tests = Object.fromEntries(
        Array.from({ length: 60 }, (_, n) => [
          `src/part${n % 40}/new${n}.test.ts`,
          text("test" + n),
        ]),
      );
      const change = Object.fromEntries(
        Array.from({ length: 240 }, (_, n) => [old(n), n < 220 ? text("file" + n) : undefined]),
      );
      const ids = [put(tests, "The tests"), put(change, "The change\n\nWhy it is so.")] as const;
      take(ids[1], true);
      yield* w.accept(ids, root, of);
      const size = Object.values({ ...tests, ...change }).reduce(
        (sum, at) => sum + (at?.length ?? 0),
        0,
      );
      expect(size).toBeGreaterThan(4_000_000);
      const ask = proposing(ids, root);
      const at = yield* w.site();
      const began = yield* TestClock.withLive(Clock.currentTimeMillis);
      const answer = yield* w.publish(w.bindingOf(at, w.request()), ask);
      const took = (yield* TestClock.withLive(Clock.currentTimeMillis)) - began;
      yield* Effect.promise(() =>
        annotate(
          `N2 request ${JSON.stringify(ask).length} bytes, change ${size} bytes, ${took} ms`,
        ),
      );
      expect(JSON.stringify(ask).length).toBeLessThan(1000);
      expect(answer).toMatchObject({ _tag: "pushed" });
      const show = (to: string) => run(own, "log", "--reverse", "--format=%T %B", `${root}..${to}`);
      expect(show(at.branch)).toBe(show(ids[1]));
      expect(run(own, "rev-parse", at.branch)).not.toBe(ids[1]);
      expect(run(own, "diff", "--shortstat", root, at.branch)).toContain("300 files changed");
    }),
);

const objectOf = (own: string, name: string) => {
  const id = run(own, "rev-parse", name);
  return join(own, "objects", id.slice(0, 2), id.slice(2));
};
/** How each thing is lost. Real Git reads every changed file to say what changed, so each loss shows before the first write. */
const losses: Readonly<Record<string, (own: string, last: CommitId) => void>> = {
  "all of it, by git gc": (own) => void run(own, "gc", "-q", "--prune=now"),
  "its last commit": (own, last) => rmSync(objectOf(own, last)),
  "a root folder": (own, last) => rmSync(objectOf(own, last + "^{tree}")),
  "a folder": (own, last) => rmSync(objectOf(own, last + ":dir")),
  "a file": (own, last) => rmSync(objectOf(own, last + ":dir/two")),
  "a file cut short": (own, last) => {
    const at = objectOf(own, last + ":dir/two");
    chmodSync(at, 0o600);
    truncateSync(at, 12);
  },
};

// Plants: wait on a lost commit. Take a Git that ended with an error for one that is down.
for (const [what, lose] of Object.entries(losses))
  for (const landed of [0, 1, 2])
    it.effect(`N7 real Git lost ${what} after ${landed} of 2 commits, and the publish ends`, () =>
      Effect.gen(function* () {
        const { own, root, put, take, w } = yield* project({ "dir/one": "1", kept: "kept" });
        const ids = [
          put({ "dir/one": "first" }, "one"),
          put({ "dir/two": "x".repeat(5000) }, "two"),
        ] as const;
        take(ids[1], false);
        yield* w.accept(ids, root, of);
        const at = yield* w.site();
        const b = w.bindingOf(at, w.request());
        if (landed === 0) lose(own, ids[1]);
        w.meet({
          before: (name) =>
            Effect.sync(() => {
              if (landed === 2 && name === "opener") lose(own, ids[1]);
            }),
          after: (name, nth) =>
            Effect.sync(() => {
              if (landed === 1 && name === "write" && nth === 1) lose(own, ids[1]);
            }),
        });
        const answer = yield* w.publish(b, proposing(ids, root));
        const refs = run(own, "for-each-ref", "--format=%(objectname)", "refs/heads/" + at.branch);
        expect(landed > 0 ? run(own, "rev-list", "--count", `${root}..${refs}`) : refs).toBe(
          landed > 0 ? String(landed) : "",
        );
        expect(answer).toEqual(
          landed === 2
            ? expect.objectContaining({ _tag: "pushed", commit: refs })
            : { _tag: "refused", why: "gone", head: refs || null },
        );
      }),
    );
