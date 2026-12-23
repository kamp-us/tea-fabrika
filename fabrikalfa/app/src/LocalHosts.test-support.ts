// What the laws of the three local processes share: one project's folder with its bare Git repository and its file, and the build host and the
// queue process as real processes over it.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

import { NodeServices } from "@effect/platform-node";
import { Build } from "@kalfa/ci";
import { ChangeRequest, RepositoryPath, Write } from "@kalfa/codehost";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { ChangeHosts, QueueHosts } from "@kalfa/os";
import { Effect, FileSystem, Layer, Option, Schedule, Schema, type Scope } from "effect";
import { ChildProcess } from "effect/process";

import { Place, projectHosts } from "./LocalHosts.ts";

export const repository = RepositoryPath.RepositoryPath.make("local/try");
const main = Ref.BranchName.make("main");
export const jobs = [Build.JobName.make("lint"), Build.JobName.make("tests")] as const;
export const FILE = `
[ci.jobs]
lint = { counts = true }
tests = { counts = true }
[ci.local]
poll-interval = "20 millis"
[ci.local.commands]
lint = ["git", "--version"]
tests = ["git", "cat-file", "-e", "HEAD:good"]
[codehost.local]
poll-interval = "20 millis"
[codehost.rules.main]
qualified = [12]
needs = []
[codehost.accounts]
project = { id = 9, name = "robot" }
people = [
  { id = 12, name = "ada", member = "human:ada" },
  { id = 13, name = "bea", member = "human:bea" },
]
`;

/**
 * Puts a `git` first on this process's `PATH`, which each process it starts gets too. It says it is `version`, refuses `--merge-base` as a Git before
 * 2.40 does, and is the real one for all else. The `PATH` is put back when the scope ends.
 */
export const olderGit = Effect.fnUntraced(function* (version: string) {
  const bin = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const script = `#!/bin/sh
for word in "$@"; do
  case "$word" in --merge-base*) echo "error: unknown option" >&2; exit 129 ;; esac
  last=$word
done
if [ "$last" = version ]; then echo "git version ${version}"; exit 0; fi
exec "${real}" "$@"
`;
  writeFileSync(bin + "/git", script, { mode: 0o755 });
  const path = process.env["PATH"];
  yield* Effect.acquireRelease(
    Effect.sync(() => void (process.env["PATH"] = bin + ":" + path)),
    () => Effect.sync(() => void (process.env["PATH"] = path)),
  );
});

/** A bare repository whose `main` holds one commit, and the project's file. */
export const scene = Effect.gen(function* () {
  const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root + "/work", encoding: "utf8" }).trim();
  for (const path of ["/work", "/home/.kalfa"]) mkdirSync(root + path, { recursive: true });
  const write = (text: string, home = root + "/home") =>
    writeFileSync(home + "/.kalfa/kalfa.toml", text);
  write(FILE);
  git("init", "--quiet", "--bare", "-b", "main", root + "/repo.git");
  git("init", "--quiet", "-b", "main");
  git("remote", "add", "origin", root + "/repo.git");
  /** Commits one file on a branch made from `main`, and pushes it. A red one takes away what the `tests` job looks for. */
  const push = (branch: string, file: string, red = false) => {
    if (branch !== "main") git("switch", "--quiet", "-c", branch, "main");
    if (red) git("rm", "--quiet", "good");
    writeFileSync(root + "/work/" + file, file + "\n");
    git("add", ".");
    git("-c", "user.name=t", "-c", "user.email=t@t.invalid", "commit", "--quiet", "-m", file);
    git("push", "--quiet", "origin", branch);
    return CommitId.make(git("rev-parse", "HEAD"));
  };
  const base = push("main", "good");
  const place = Place.make({
    settings: root + "/home",
    git: root + "/repo.git",
    builds: root + "/builds.db",
    changes: root + "/changes.db",
    repository,
    target: main,
  });
  /** Another project, whose files lie in the same folder as this one's. */
  const beside = (text: string) => {
    const home = root + "/home-beside";
    mkdirSync(home + "/.kalfa", { recursive: true });
    write(text, home);
    git("clone", "--quiet", "--bare", place.git, root + "/repo-beside.git");
    return Place.make({
      ...place,
      settings: home,
      git: root + "/repo-beside.git",
      builds: root + "/builds-beside.db",
      changes: root + "/changes-beside.db",
      repository: RepositoryPath.RepositoryPath.make("local/beside"),
    });
  };
  /**
   * Makes a file that the processes may read but not write, and gives a way to start one. File modes do not stop root, so under root the
   * file stays root's, and the process gets an account of its own that owns all the rest.
   */
  const readOnly = (path: string) => {
    const account = process.getuid!() === 0 ? 65_534 : undefined;
    if (account !== undefined) execFileSync("chown", ["-R", `${account}:${account}`, root]);
    writeFileSync(path, "", { mode: 0o444 });
    return (mode: "builds" | "queue") => child(mode, "never", place, account);
  };
  const child = (mode: "builds" | "queue", kill = "never", at = place, account?: number) =>
    ChildProcess.make(
      process.execPath,
      [
        import.meta.dirname + "/LocalHosts.process.test-support.ts",
        mode,
        Schema.encodeSync(Schema.fromJsonString(Place))(at),
        kill,
        ...(account === undefined ? [] : [String(account)]),
      ],
      { stdin: "ignore" },
    );
  const project = Layer.build(projectHosts(place));
  /** The project's hosts, once the two processes have put in place what it needs. */
  const ready = Effect.retry(
    project,
    Schedule.max([Schedule.spaced("50 millis"), Schedule.recurs(200)]),
  );
  const bare = (...args: string[]) => git("--git-dir", root + "/repo.git", ...args);
  return { root, base, push, place, beside, readOnly, child, project, ready, write, bare, git };
});

export const until = <A, E, R>(
  what: string,
  read: Effect.Effect<A, E, R>,
  is: (value: A) => boolean,
  seconds = 10,
) =>
  Effect.gen(function* () {
    for (let left = 40 * seconds; left > 0; left--) {
      const value = yield* read;
      if (is(value)) return value;
      yield* Effect.sleep("25 millis");
    }
    return yield* Effect.die(what + " never came");
  });
/** Opens a branch as a change and asks to queue it, as `changerequest` and `deliver` do. */
export const queued = Effect.fnUntraced(function* (
  branch: string,
  commit: CommitId,
  path = repository,
) {
  const change = yield* (yield* (yield* ChangeHosts).opener(path)).write(
    Write.Write.open(
      path,
      new ChangeRequest.OpenAsk({
        source: { repository: path, name: Ref.BranchName.make(branch) },
        target: main,
        title: branch,
        description: "",
        draft: false,
      }),
    ),
  );
  const hosts = yield* QueueHosts;
  const rule = Option.getOrThrow(yield* hosts.rule(path, main));
  yield* (yield* hosts.writer(path)).write(
    Write.Write.queue({
      request: "ask " + branch,
      change: change.id,
      expected: commit,
      terms: { rule, ci: [".github/**", ".kalfa/kalfa.toml"] },
    }),
  );
  return change.id;
});

export const law = <A, E>(
  body: Effect.Effect<A, E, Layer.Success<typeof NodeServices.layer> | Scope.Scope>,
) => body.pipe(Effect.scoped, Effect.provide(NodeServices.layer));
