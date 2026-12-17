import { describe, expect, it } from "@effect/vitest";
import { Recorder } from "@kampus/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Result from "effect/Result";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";

import * as GitLaws from "./GitLaws.test-support.ts";
import { fixture, git } from "./RepositoriesGit.test-support.ts";

const formats = [
  { format: "sha1", branch: "stable", objectId: /^[0-9a-f]{40}$/ },
  { format: "sha256", branch: "release", objectId: /^[0-9a-f]{64}$/ },
] as const;

describe.each(GitLaws.gits)("T878 fixture, $name git", ({ services }) => {
  for (const { format, branch, objectId } of formats) {
    it.effect(`scenario: fixture returns a populated ${format} clone on ${branch}`, () =>
      Effect.gen(function* () {
        const { fs, path, origin, repo, commit } = yield* fixture(format, branch);
        expect(commit).toMatch(objectId);
        expect(yield* git(origin, ["rev-parse", "--show-object-format"])).toBe(format);
        expect(yield* git(repo, ["rev-parse", "--show-object-format"])).toBe(format);
        expect(yield* git(repo, ["config", "--local", "--get", "remote.origin.url"])).toBe(origin);

        const head = `ref: refs/heads/${branch}\tHEAD\n${commit}\tHEAD`;
        expect(yield* git(repo, ["ls-remote", "--symref", "--", "origin", "HEAD"])).toBe(head);
        const localRefs = yield* git(repo, ["ls-remote", "--symref", "--", ".", "HEAD"]);
        expect(localRefs.split("\n").filter((line) => line.endsWith("\tHEAD"))).toEqual(
          head.split("\n"),
        );
        expect(yield* git(repo, ["rev-parse", `refs/remotes/origin/${branch}`])).toBe(commit);
        expect(yield* fs.readFileString(path.join(repo, ".fabrika/fabrika.toml"))).toBe(
          'fabrika-version = "0.0.0"\n',
        );
        expect(yield* fs.readFileString(path.join(repo, "source.txt"))).toBe("committed source");
      }).pipe(Effect.provide(services)),
    );
  }
});

const Spawner = ChildProcessSpawner.ChildProcessSpawner;
const encoder = new TextEncoder();
const handle = (code: number, stdout: string, stderr: string) => {
  const out = encoder.encode(stdout);
  const err = encoder.encode(stderr);
  return ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(1),
    exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(code)),
    exitStatus: Effect.succeed({ _tag: "Exited", code: ChildProcessSpawner.ExitCode(code) }),
    isRunning: Effect.succeed(false),
    kill: () => Effect.void,
    stdin: Sink.drain,
    stdout: Stream.make(out),
    stderr: Stream.make(err),
    all: Stream.make(out, err),
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    unref: Effect.succeed(Effect.void),
  });
};

const fixtureFiles = Layer.merge(
  Path.layer,
  FileSystem.layerNoop({
    makeTempDirectoryScoped: () => Effect.succeed("/fixture"),
    makeDirectory: () => Effect.void,
    writeFileString: () => Effect.void,
  }),
);

for (const stdout of ["", "partial output\n"]) {
  it.effect(
    `scenario: fixture stops at a refused push ${stdout === "" ? "without" : "with"} stdout`,
    () => {
      const diagnostic =
        "fatal: the receiving end does not support this repository's hash algorithm";
      const refused = handle(128, stdout, `  ${diagnostic}\n`);
      const succeeded = handle(0, "", "");
      let released = 0;
      const spawner = ChildProcessSpawner.make((command) =>
        Effect.acquireRelease(
          Effect.succeed(
            ChildProcess.isStandardCommand(command) && command.args[0] === "push"
              ? refused
              : succeeded,
          ),
          () =>
            Effect.sync(() => {
              released++;
            }),
        ),
      );

      return Effect.gen(function* () {
        const result = yield* Effect.result(fixture("sha256", "release"));
        expect(Result.isFailure(result)).toBe(true);
        const failure = Result.getOrThrow(Result.flip(result));
        expect(failure.message).toBe(
          `git push /fixture/origin.git release exited 128: ${diagnostic}`,
        );
        expect(yield* Recorder.calls(Spawner)).toHaveLength(5);
        expect(released).toBe(5);
        const calls = yield* Recorder.calls(Spawner, "spawn");
        expect(
          calls.map(([command]) =>
            ChildProcess.isStandardCommand(command) ? command.args[0] : null,
          ),
        ).toEqual(["init", "init", "add", "commit", "push"]);
      }).pipe(Effect.provide(Layer.merge(fixtureFiles, Recorder.layer(Spawner, spawner))));
    },
  );
}

it.effect("scenario: git returns trimmed stdout from one successful child even with stderr", () => {
  let released = 0;
  const spawner = ChildProcessSpawner.make(() =>
    Effect.acquireRelease(Effect.succeed(handle(0, "  tip\n", "note\n")), () =>
      Effect.sync(() => {
        released++;
      }),
    ),
  );

  return Effect.gen(function* () {
    expect(yield* git("/fixture", ["rev-parse", "HEAD"])).toBe("tip");
    expect(yield* Recorder.calls(Spawner)).toHaveLength(1);
    expect(released).toBe(1);
  }).pipe(Effect.provide(Recorder.layer(Spawner, spawner)));
});
