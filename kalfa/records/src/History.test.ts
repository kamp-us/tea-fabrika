// The process adapter of `History` (ticket 3667, .kalfa/quests/records-search-PLAN.md, law L11): which git commands it
// runs, and how it reads what git prints. A stand-in spawner answers each command from a table, so no law starts git.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Arbitrary, Effect, Layer, Option, PlatformError, Sink, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { commitOf } from "./cli.search.test-support.ts";
import { History } from "./History.ts";
import { pick } from "./Records.files.test-support.ts";

const check = (fast: number, full: number) => ({
  arbitrary: { seed: 3667, runs: runsFor({ fast, full }) },
});

/** What git answers one command with. */
interface Reply {
  readonly code: number;
  readonly stdout: string;
}

/** A spawner that answers every git command with `answer(args)` and records each command's arguments. */
const spawner = (answer: (args: ReadonlyArray<string>) => Reply) => {
  const calls: Array<ReadonlyArray<string>> = [];

  const layer = Layer.succeed(ChildProcessSpawner.ChildProcessSpawner)(
    ChildProcessSpawner.make((command) =>
      Effect.sync(() => {
        const args = ChildProcess.isStandardCommand(command) ? command.args.map(String) : [];

        calls.push(args);

        const reply = answer(args);
        const out = Stream.make(new TextEncoder().encode(reply.stdout));

        return ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(1),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(reply.code)),
          exitStatus: Effect.succeed({
            _tag: "Exited",
            code: ChildProcessSpawner.ExitCode(reply.code),
          }),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          stdin: Sink.drain,
          stdout: out,
          stderr: Stream.empty,
          all: out,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void),
        });
      }),
    ),
  );

  return { layer, calls };
};

/** (h) Path parts: spaces, tabs, line breaks and non-ASCII letters. */
const NAMES = [
  "a.md",
  "b c.md",
  "tab\there.md",
  "line\nbreak.md",
  "Ünlü.md",
  "deep/x.md",
  "çay ölü.md",
] as const;

/** (h) 0 to 10 commits, newest first, each deleting 0 to 4 paths; a path may be deleted in more than one. */
const commits = Arbitrary.array(Arbitrary.array(pick(NAMES), { maxLength: 4 }), {
  maxLength: 10,
}).pipe(
  Arbitrary.map((drawn) =>
    drawn.map((paths, n) => ({ commit: commitOf(n * 7919 + 1), paths: [...new Set(paths)] })),
  ),
);

/** What `git log -z --name-only --format=%x01%h` prints: each commit's line, then its paths, each ended by a NUL. */
const printed = (
  list: ReadonlyArray<{ readonly commit: string; readonly paths: ReadonlyArray<string> }>,
) =>
  list
    .map(
      ({ commit, paths }) =>
        `\u0001${commit}\u0000${paths.length === 0 ? "" : `\n${paths.join("\u0000")}\u0000`}`,
    )
    .join("");

const LOG = [
  "log",
  "--diff-filter=D",
  "--no-renames",
  "--name-only",
  "-z",
  "--format=%x01%h",
  "--",
  "*.md",
];

// Plants: drop `--no-renames`; keep every deletion of a path; keep the oldest deletion of a path.
it.effect.prop(
  "L11 property: `deleted` runs exactly `git -C <top> log --diff-filter=D --no-renames --name-only -z --format=%x01%h -- *.md` and reads its output into one deletion per path, the newest, newest first",
  { list: commits, top: pick(["/repo", "/home/me/notes"]) },
  ({ list, top }) =>
    Effect.gen(function* () {
      const git = spawner(() => ({ code: 0, stdout: printed(list) }));
      const found = yield* Effect.gen(function* () {
        const history = yield* History;

        return yield* history.deleted(top);
      }).pipe(Effect.provide(History.layer.pipe(Layer.provide(git.layer))));
      const newest = new Map<string, string>();

      for (const { commit, paths } of list) {
        for (const path of paths) {
          if (!newest.has(path)) {
            newest.set(path, commit);
          }
        }
      }

      expect(git.calls).toEqual([["-C", top, ...LOG]]);
      expect(found.map(({ path, commit }) => [path, commit])).toEqual([...newest]);
    }),
  check(50, 300),
);

// Plants: read a non-zero `rev-parse` as a top; split `config -z` output on line breaks alone.
it.effect(
  "scenario: `top` reads `rev-parse --show-toplevel` and is none outside a repo; `remotes` reads each remote URL from `config -z --get-regexp`, none when git finds none",
  () =>
    Effect.gen(function* () {
      const git = spawner((args) => {
        if (args.includes("rev-parse")) {
          return args[1] === "/repo/sub"
            ? { code: 0, stdout: "/repo\n" }
            : { code: 128, stdout: "" };
        }

        return args[1] === "/repo"
          ? {
              code: 0,
              stdout:
                "remote.origin.url\ngit@host:o/r.git\u0000remote.up.url\nhttps://host/u/r\u0000",
            }
          : { code: 1, stdout: "" };
      });
      const run = Effect.gen(function* () {
        const history = yield* History;

        return {
          inside: yield* history.top("/repo/sub"),
          outside: yield* history.top("/elsewhere"),
          remotes: yield* history.remotes("/repo"),
          none: yield* history.remotes("/bare"),
        };
      }).pipe(Effect.provide(History.layer.pipe(Layer.provide(git.layer))));
      const found = yield* run;

      expect(found.inside).toEqual(Option.some("/repo"));
      expect(found.outside).toEqual(Option.none());
      expect(found.remotes).toEqual(["git@host:o/r.git", "https://host/u/r"]);
      expect(found.none).toEqual([]);
      expect(git.calls).toContainEqual(["-C", "/repo/sub", "rev-parse", "--show-toplevel"]);
      expect(git.calls).toContainEqual([
        "-C",
        "/repo",
        "config",
        "-z",
        "--get-regexp",
        "^remote\\..*\\.url$",
      ]);
    }),
);

// Plant: answer a spawn that fails with no remotes, so the warning is never given.
it.effect("scenario: a git that cannot start fails each call with a `HistoryError`", () =>
  Effect.gen(function* () {
    const failing = Layer.succeed(ChildProcessSpawner.ChildProcessSpawner)(
      ChildProcessSpawner.make(() =>
        Effect.fail(
          // oxlint-disable-next-line fabrika/no-hand-tag -- edge: Effect's PlatformError takes its system error tag as `_tag`
          PlatformError.systemError({
            _tag: "NotFound",
            module: "ChildProcess",
            method: "spawn",
            pathOrDescriptor: "git",
          }),
        ),
      ),
    );
    const errors = yield* Effect.gen(function* () {
      const history = yield* History;

      return yield* Effect.all([
        Effect.flip(history.top("/repo")),
        Effect.flip(history.remotes("/repo")),
        Effect.flip(history.deleted("/repo")),
      ]).pipe(Effect.map((errors) => errors.map((error) => error._tag)));
    }).pipe(Effect.provide(History.layer.pipe(Layer.provide(failing))));

    expect(errors).toEqual(["HistoryError", "HistoryError", "HistoryError"]);
  }),
);
