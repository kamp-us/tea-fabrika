// T878, fabrika/, L1/L2/L10/L17. Git owns the objects; failures are injected at its process edge.
// The repository laws run on memory git, and on real git too at depth `full` (0535, GitLaws). Its
// spawner passes commands to Node's real one and it makes temp folders, so it is `.integration.` (0584).
import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Recorder, runsFor } from "@kampus/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Digest from "effect/crypto/Digest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Function from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import * as fc from "fast-check";

import { Repositories } from "../../repositories/Repositories.ts";
import * as GitLaws from "./GitLaws.test-support.ts";
import {
  fixture,
  git,
  gitCommandBudget,
  runs,
  withReader,
} from "./RepositoriesGit.test-support.ts";

// Fixture (init, clone, add, commit, push, rev-parse), initial open, four moves
// (at most checkout/add/commit/push plus ls-tree/cat-file), worktree add, alias open.
const pinnedReadGitCommands = 6 + 12 + 4 * (4 + 2) + 1 + 12;

// Fixture, remove/commit/push, absent open, revert/push, four faulted opens,
// remove origin, then the final open's four metadata commands (pre-2908 counts, see test-support).
const failedReadGitCommands = 6 + 3 + 12 + 2 + 4 * 11 + 1 + 4;

// Fixture, then add/commit/push and twelve open commands for each move (pre-2908 count, see test-support).
const legacyGitCommands = 6 + 4 * (3 + 12);

const text = (bytes: Uint8Array | null) =>
  bytes === null ? null : new TextDecoder().decode(bytes);

const services = Layer.mergeAll(NodeServices.layer, Digest.layerWebCrypto);

const standInChild = Effect.fnUntraced(function* () {
  let running = false;
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      running = true;
    }),
    () =>
      Effect.sync(() => {
        running = false;
      }),
  );

  return ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(1),
    exitCode: Effect.never,
    exitStatus: Effect.never,
    isRunning: Effect.sync(() => running),
    kill: () => Effect.void,
    stdin: Sink.drain,
    stdout: Stream.never,
    stderr: Stream.empty,
    all: Stream.never,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    unref: Effect.succeed(Effect.void),
  });
});

const checkCleanupCell = Effect.fnUntraced(function* (
  cell: number,
  {
    repo,
    person,
    origin,
    commit,
    missing,
    memory,
  }: {
    readonly repo: string;
    readonly person: string;
    readonly origin: string;
    readonly commit: string;
    readonly missing: string;
    readonly memory: boolean;
  },
) {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const move = cell % 3;
  let held = 0;
  const children: Array<ChildProcessSpawner.ChildProcessHandle> = [];
  const directories: Array<string> = [];
  const entered = yield* Deferred.make<void>();

  const trackedFs: FileSystem.FileSystem = {
    ...fs,
    makeTempDirectoryScoped: (options) =>
      fs
        .makeTempDirectoryScoped(options)
        .pipe(Effect.tap((directory) => Effect.sync(() => directories.push(directory)))),
  };

  const tracked = ChildProcessSpawner.make((command) =>
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          held++;
        }),
        () =>
          Effect.sync(() => {
            held--;
          }),
      );

      const child = yield* move !== 2
        ? spawner.spawn(command)
        : memory
          ? standInChild()
          : spawner.spawn(
              ChildProcess.make(process.execPath, ["-e", "setInterval(() => {}, 1000)"]),
            );
      children.push(child);
      yield* Deferred.succeed(entered, undefined);

      return child;
    }),
  );

  const operation = withReader(
    person,
    Effect.gen(function* () {
      return yield* (yield* Repositories).open(repo);
    }),
  ).pipe(
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, tracked),
    Effect.provideService(FileSystem.FileSystem, trackedFs),
  );

  if (move === 0) {
    const pinned = yield* operation;
    expect(pinned.snapshot).toMatchObject({
      commit,
      text: 'fabrika-version = "0.0.0"\n',
    });
  } else if (move === 1) {
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* Effect.acquireRelease(git(repo, ["remote", "set-url", "origin", missing]), () =>
          git(repo, ["remote", "set-url", "origin", origin]).pipe(Effect.orDie),
        );
        expect(yield* Effect.result(operation)).toMatchObject({
          _tag: "Failure",
          failure: { _tag: "RepositoriesError", reason: { _tag: "DefaultUnknown" } },
        });
      }),
    );
  } else {
    const fiber = yield* operation.pipe(Effect.forkScoped);
    yield* Deferred.await(entered);
    yield* Fiber.interrupt(fiber);
    const exit = yield* Fiber.await(fiber);
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true);
  }

  expect(held).toBe(0);
  expect(children.length).toBeGreaterThan(0);
  for (const child of children) {
    expect(yield* child.isRunning).toBe(false);
  }

  if (move !== 2) {
    expect(directories.length).toBeGreaterThan(0);
  }

  for (const directory of directories) {
    expect(yield* fs.exists(directory)).toBe(false);
  }
});

const checkCleanupTape = Effect.fnUntraced(function* (
  seed: { readonly origin: string; readonly commit: string },
  tape: ReadonlyArray<number>,
  memory: boolean,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const tapeRoot = yield* Effect.scoped(
    Effect.gen(function* () {
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t878-tape-" });
      const repo = path.join(root, "selected");
      const person = path.join(root, "person");
      yield* fs.makeDirectory(person);
      yield* git(root, ["clone", seed.origin, repo]);

      for (const cell of tape) {
        yield* checkCleanupCell(cell, {
          repo,
          person,
          origin: seed.origin,
          commit: seed.commit,
          missing: path.join(root, "missing.git"),
          memory,
        });
      }

      return root;
    }),
  );
  expect(yield* fs.exists(tapeRoot)).toBe(false);
});

describe.each(GitLaws.gits)("T878 pinned repository reads, $name git", (layer) => {
  it(
    "L1: every prefix keeps the pinned tree after checkout edits, branch switches and origin moves",
    () =>
      fc.assert(
        fc.asyncProperty(
          fc.constantFrom("sha1" as const, "sha256" as const),
          fc.stringMatching(/^[a-z][a-z0-9]{0,7}$/).map((word) => `trunk-${word}`),
          fc.array(fc.nat(), { minLength: 1, maxLength: 4 }),
          async (format, branch, tape) =>
            Effect.runPromise(
              Effect.scoped(
                Effect.gen(function* () {
                  const f = yield* fixture(format, branch);
                  yield* withReader(
                    f.person,
                    Effect.gen(function* () {
                      const service = yield* Repositories;
                      const pinned = yield* service.open(f.repo);
                      expect(pinned.snapshot).toMatchObject({
                        branch,
                        commit: f.commit,
                        text: 'fabrika-version = "0.0.0"\n',
                      });
                      expect(pinned.snapshot.commit).toHaveLength(format === "sha1" ? 40 : 64);
                      const hash = pinned.snapshot.hash;

                      for (const cell of tape) {
                        const move = cell % 4;

                        if (move === 0) {
                          yield* f.fs.writeFileString(
                            f.path.join(f.repo, ".fabrika/fabrika.toml"),
                            "dirty = true\n",
                          );
                          yield* f.fs.writeFileString(
                            f.path.join(f.repo, "source.txt"),
                            `dirty ${cell}`,
                          );
                          yield* f.fs.writeFileString(
                            f.path.join(f.repo, "fabrika.toml"),
                            "checkout-only legacy file",
                          );
                        } else if (move === 1) {
                          yield* git(f.repo, ["checkout", "--force", "--detach", f.commit]);
                        } else if (move === 2) {
                          yield* git(f.repo, ["checkout", "--force", "-B", branch]);
                          yield* f.fs.writeFileString(
                            f.path.join(f.repo, "source.txt"),
                            `new ${cell}`,
                          );
                          yield* git(f.repo, ["add", "-u"]);
                          yield* git(f.repo, ["commit", "--allow-empty", "-m", "move"]);
                          yield* git(f.repo, ["push", "--force", "origin", branch]);
                        } else {
                          yield* f.fs.remove(f.path.join(f.repo, ".fabrika/fabrika.toml"), {
                            force: true,
                          });
                        }

                        expect(text(yield* pinned.read("source.txt"))).toBe("committed source");
                        expect(pinned.snapshot.hash).toBe(hash);
                        expect(pinned.snapshot.commit).toBe(f.commit);
                      }

                      // A linked worktree is an alias for this clone, even when detached.
                      const linked = f.path.join(f.root, "linked");
                      yield* git(f.repo, ["worktree", "add", "--detach", linked, f.commit]);
                      const alias = yield* service.open(linked);
                      expect(alias.snapshot.key).toBe(pinned.snapshot.key);
                    }),
                  );
                }),
              ).pipe(Effect.provide(layer.services)),
            ),
        ),
        runs,
      ),
    runs.numRuns * pinnedReadGitCommands * gitCommandBudget,
  );

  it(
    "L2: only an absent tree entry is an empty document; every requested Git failure refuses",
    () =>
      fc.assert(
        fc.asyncProperty(fc.array(fc.nat(), { minLength: 1, maxLength: 4 }), async (tape) =>
          Effect.runPromise(
            Effect.scoped(
              Effect.gen(function* () {
                const f = yield* fixture("sha1", "release");
                yield* git(f.repo, ["rm", ".fabrika/fabrika.toml"]);
                yield* git(f.repo, ["commit", "-m", "absent"]);
                yield* git(f.repo, ["push", "origin", f.branch]);

                const absent = yield* withReader(
                  f.person,
                  Effect.gen(function* () {
                    return yield* (yield* Repositories).open(f.repo);
                  }),
                );

                expect(absent.snapshot.text).toBeNull();
                // Restore the committed document for blob/type failures, without touching this checkout's git.
                yield* git(f.repo, ["revert", "--no-edit", "HEAD"]);
                yield* git(f.repo, ["push", "origin", f.branch]);
                const real = yield* ChildProcessSpawner.ChildProcessSpawner;
                const object = Function.pipe("a", Str.repeat(40));
                const validHead = `ref: refs/heads/release\tHEAD\n${object}\tHEAD\n`;
                const commonDirectory = yield* git(f.repo, [
                  "rev-parse",
                  "--path-format=absolute",
                  "--git-common-dir",
                ]);
                const settingsListed = yield* git(f.repo, [
                  "ls-tree",
                  "-z",
                  "HEAD",
                  "--",
                  ".fabrika/fabrika.toml",
                ]);
                const settingsRecord = `${Function.pipe(settingsListed, Str.replace(/\0$/, ""))}\0`;

                // A fault with `missing` also answers the commit check with git's miss, so a fetch is due.
                const faults: ReadonlyArray<{
                  readonly operation: string;
                  readonly flag: string;
                  readonly output: string | Uint8Array;
                  readonly code: number;
                  readonly missing?: true;
                }> = [
                  { operation: "fetch", flag: "--no-tags", output: "", code: 1, missing: true },
                  { operation: "ls-tree", flag: ".fabrika/fabrika.toml", output: "", code: 1 },
                  { operation: "cat-file", flag: "blob", output: "", code: 1 },
                  { operation: "ls-remote", flag: "--symref", output: "", code: 1 },
                  { operation: "rev-parse", flag: "--verify", output: "", code: 1 },
                  { operation: "rev-parse", flag: "--verify", output: "not-an-object", code: 0 },
                  // An unknown format with the clone's own common directory, so the format check is what refuses.
                  {
                    operation: "rev-parse",
                    flag: "--show-object-format",
                    output: `sha999\n${commonDirectory}\n`,
                    code: 0,
                  },
                  {
                    operation: "ls-remote",
                    flag: "--symref",
                    output: `${object}\tHEAD\n`,
                    code: 0,
                  },
                  {
                    operation: "ls-remote",
                    flag: "--symref",
                    output: validHead + validHead,
                    code: 0,
                  },
                  {
                    operation: "ls-remote",
                    flag: "--symref",
                    output: "ref: refs/heads/release\tHEAD\n",
                    code: 0,
                  },
                  {
                    operation: "ls-remote",
                    flag: "--symref",
                    output: Function.pipe(validHead, Str.replace(object, "invalid")),
                    code: 0,
                  },
                  {
                    operation: "ls-tree",
                    flag: ".fabrika/fabrika.toml",
                    output: `040000 tree ${object}\t.fabrika/fabrika.toml\0`,
                    code: 0,
                  },
                  {
                    operation: "ls-tree",
                    flag: ".fabrika/fabrika.toml",
                    output: `160000 commit ${object}\t.fabrika/fabrika.toml\0`,
                    code: 0,
                  },
                  {
                    operation: "ls-tree",
                    flag: ".fabrika/fabrika.toml",
                    output: `120000 blob ${object}\t.fabrika/fabrika.toml\0`,
                    code: 0,
                  },
                  {
                    operation: "ls-tree",
                    flag: ".fabrika/fabrika.toml",
                    output: `100644 blob ${object}\twrong-path\0`,
                    code: 0,
                  },
                  {
                    operation: "ls-tree",
                    flag: ".fabrika/fabrika.toml",
                    output: `100644 blob ${object}\t.fabrika/fabrika.toml`,
                    code: 0,
                  },
                  {
                    operation: "cat-file",
                    flag: "blob",
                    output: new Uint8Array([0xc3, 0x28]),
                    code: 0,
                  },
                  // The same settings path listed twice, each record well formed.
                  {
                    operation: "ls-tree",
                    flag: ".fabrika/fabrika.toml",
                    output: settingsRecord + settingsRecord,
                    code: 0,
                  },
                  // The object format with no common directory after it.
                  {
                    operation: "rev-parse",
                    flag: "--show-object-format",
                    output: "sha1\n",
                    code: 0,
                  },
                ];

                for (const cell of tape) {
                  const fault = faults[cell % faults.length]!;
                  let hits = 0;

                  const injected = ChildProcessSpawner.make((command) => {
                    const faulted =
                      command._tag === "StandardCommand" &&
                      command.args.includes(fault.operation) &&
                      command.args.includes(fault.flag);

                    const missed =
                      fault.missing === true &&
                      command._tag === "StandardCommand" &&
                      command.args.includes("rev-parse") &&
                      command.args.includes("--verify");

                    if (faulted || missed) {
                      hits += faulted ? 1 : 0;

                      const output = faulted ? fault.output : "";
                      const bytes = Predicate.isString(output)
                        ? new TextEncoder().encode(output)
                        : output;

                      return Effect.succeed(
                        ChildProcessSpawner.makeHandle({
                          pid: ChildProcessSpawner.ProcessId(1),
                          exitCode: Effect.succeed(
                            ChildProcessSpawner.ExitCode(faulted ? fault.code : 128),
                          ),
                          exitStatus: Effect.succeed({
                            _tag: "Exited",
                            code: ChildProcessSpawner.ExitCode(faulted ? fault.code : 128),
                          }),
                          isRunning: Effect.succeed(false),
                          kill: () => Effect.void,
                          stdin: Sink.drain,
                          stdout: Stream.make(bytes),
                          stderr: Stream.empty,
                          all: Stream.make(bytes),
                          getInputFd: () => Sink.drain,
                          getOutputFd: () => Stream.empty,
                          unref: Effect.succeed(Effect.void),
                        }),
                      );
                    }

                    return real.spawn(command);
                  });

                  const exit = yield* withReader(
                    f.person,
                    Effect.gen(function* () {
                      return yield* (yield* Repositories).open(f.repo);
                    }),
                  ).pipe(
                    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, injected),
                    Effect.exit,
                  );

                  expect(hits).toBeGreaterThan(0);
                  expect(Exit.isFailure(exit)).toBe(true);

                  if (Exit.isFailure(exit)) {
                    const fail = Option.getOrUndefined(
                      Arr.findFirst(exit.cause.reasons, (r) => r._tag === "Fail"),
                    );
                    expect(fail?._tag === "Fail" && fail.error._tag).toBe("RepositoriesError");
                  }
                }

                // Named replacement for Load's former repo disk-failure law.
                const missingOrigin = yield* git(f.repo, ["remote", "remove", "origin"]);
                void missingOrigin;

                const refused = yield* withReader(
                  f.person,
                  Effect.gen(function* () {
                    return yield* (yield* Repositories).open(f.repo);
                  }),
                ).pipe(Effect.exit);

                expect(Exit.isFailure(refused)).toBe(true);
              }),
            ).pipe(Effect.provide(layer.services)),
          ),
        ),
        runs,
      ),
    runs.numRuns * failedReadGitCommands * gitCommandBudget,
  );

  it(
    "L2: each committed legacy-file combination keeps its refusal rule despite opposite checkout files",
    () =>
      fc.assert(
        fc.asyncProperty(fc.array(fc.nat(), { minLength: 1, maxLength: 4 }), async (tape) =>
          Effect.runPromise(
            Effect.scoped(
              Effect.gen(function* () {
                const f = yield* fixture("sha1", "release");
                const names = ["fabrika.toml", ".fabrika.jsonc", ".fabrika/fabrika.toml"];

                for (const cell of tape) {
                  const world = cell % 4;

                  for (const name of names) {
                    yield* f.fs.remove(f.path.join(f.repo, name), { force: true });
                  }

                  yield* f.fs.writeFileString(
                    f.path.join(f.repo, world < 2 ? "fabrika.toml" : ".fabrika.jsonc"),
                    world < 2 ? "" : "{}",
                  );

                  if (world % 2 === 1) {
                    yield* f.fs.writeFileString(f.path.join(f.repo, ".fabrika/fabrika.toml"), "");
                  }

                  yield* git(f.repo, ["add", "-A"]);
                  yield* git(f.repo, ["commit", "--allow-empty", "-m", "legacy combination"]);
                  yield* git(f.repo, ["push", "origin", f.branch]);

                  // The checkout claims the opposite of the committed refusal or allowance.
                  for (const name of names) {
                    yield* f.fs.remove(f.path.join(f.repo, name), { force: true });
                  }

                  if (world === 3) {
                    yield* f.fs.writeFileString(f.path.join(f.repo, "fabrika.toml"), "");
                  } else {
                    yield* f.fs.writeFileString(f.path.join(f.repo, ".fabrika/fabrika.toml"), "");
                  }

                  const result = yield* withReader(
                    f.person,
                    Effect.gen(function* () {
                      return yield* (yield* Repositories).open(f.repo);
                    }),
                  ).pipe(Effect.exit);

                  expect(Exit.isSuccess(result)).toBe(world === 3);

                  if (Exit.isSuccess(result)) {
                    expect(result.value.snapshot.text).toBe("");
                  }
                }
              }),
            ).pipe(Effect.provide(layer.services)),
          ),
        ),
        runs,
      ),
    runs.numRuns * legacyGitCommands * gitCommandBudget,
  );

  it("L10: success, refusal and interruption release every acquired Git child and temporary directory", ({
    signal,
    onTestFinished,
  }) => {
    const run = Effect.runPromise(
      Effect.gen(function* () {
        const gitServices = yield* Layer.build(layer.services);
        const seed = yield* Effect.gen(function* () {
          const seed = yield* fixture("sha1", "stable");
          // On timeout, abort the tape before closing the seed's Git environment.
          yield* Effect.uninterruptible(
            Effect.promise(() =>
              fc.assert(
                fc.asyncProperty(
                  fc.array(fc.nat(), { minLength: 1, maxLength: 4 }),
                  async (tape) => {
                    signal.throwIfAborted();
                    await Effect.runPromiseWith(gitServices)(
                      checkCleanupTape(seed, tape, layer.name === "memory"),
                      {
                        signal,
                      },
                    );
                  },
                ),
                { seed: 119120, numRuns: runsFor({ fast: 10, full: 100 }) },
              ),
            ),
          );

          return seed;
        }).pipe(Effect.scoped, Effect.provide(gitServices));
        expect(yield* seed.fs.exists(seed.root)).toBe(false);
      }).pipe(Effect.scoped),
      { signal },
    );
    onTestFinished(() => run.catch(() => undefined));

    return run;
  });

  it.effect("scenario: L17: a pinned directory entry is refused before a blob read", () =>
    Effect.gen(function* () {
      const f = yield* fixture("sha1", "stable");
      const intro = "committed introduction";
      yield* f.fs.makeDirectory(f.path.join(f.repo, "docs"));
      yield* f.fs.writeFileString(f.path.join(f.repo, "docs/intro.txt"), intro);
      yield* git(f.repo, ["add", "."]);
      yield* git(f.repo, ["commit", "-m", "add docs"]);
      yield* git(f.repo, ["push", "origin", f.branch]);
      const commit = yield* git(f.repo, ["rev-parse", "HEAD"]);
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const recorder = Recorder.layer(ChildProcessSpawner.ChildProcessSpawner, spawner);
      const spawnCalls = Recorder.calls(ChildProcessSpawner.ChildProcessSpawner, "spawn");

      yield* withReader(
        f.person,
        Effect.gen(function* () {
          const pinned = yield* (yield* Repositories).open(f.repo);
          const beforeRead = (yield* spawnCalls).length;
          const directory = yield* Effect.result(pinned.read("docs"));
          const commands = (yield* spawnCalls)
            .slice(beforeRead)
            .flatMap(([command]) =>
              ChildProcess.isStandardCommand(command) ? [command.args] : [],
            );
          expect(commands.find((args) => args.includes("ls-tree"))?.slice(-5)).toEqual([
            "ls-tree",
            "-z",
            commit,
            "--",
            "docs",
          ]);
          expect(commands.filter((args) => args.includes("cat-file"))).toEqual([]);
          expect(directory).toMatchObject({
            _tag: "Failure",
            failure: { _tag: "RepositoriesError", reason: { _tag: "ReadFailed" } },
          });
          expect(text(yield* pinned.read("docs/intro.txt"))).toBe(intro);
          expect(yield* pinned.read("missing")).toBeNull();
        }),
      ).pipe(Effect.provide(recorder));
    }).pipe(Effect.provide(layer.services)),
  );
});

// In-process Git replies exercise the adapter in a box. The real-Git laws above still run on the lead.
it.effect.prop(
  "L1/L2/L10: injected reader prefixes pin objects, refuse failed reads and release scoped handles",
  {
    width: Schema.Literals([40, 64]),
    tape: Arbitrary.array(Arbitrary.schema(Schema.Natural), { minLength: 1, maxLength: 8 }),
  },
  ({ width, tape }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "t878-reader-" });
        const repo = path.join(root, "selected");
        const common = path.join(root, "common");
        yield* fs.makeDirectory(common);
        yield* fs.makeDirectory(path.join(repo, ".fabrika"), { recursive: true });

        const first = Function.pipe("a", Str.repeat(width)),
          second = Function.pipe("b", Str.repeat(width));

        const documentId = Function.pipe("c", Str.repeat(width)),
          firstBlob = Function.pipe("d", Str.repeat(width)),
          secondBlob = Function.pipe("e", Str.repeat(width));

        let head = first;
        let fault: "fetch" | "tree" | "blob" | "type" | "absent" | null = null;
        let held = 0;
        let stopped = false;
        const interrupted = yield* Deferred.make<void>();
        const directories: Array<string> = [];
        const temporary = new Set<string>();
        const isolatedBase = path.join(root, "isolated");
        let serial = 0;

        const trackedFs: FileSystem.FileSystem = {
          ...fs,
          // Git never runs here, so its private folders can be scoped handles instead of disk writes.
          makeTempDirectoryScoped: () =>
            Effect.acquireRelease(
              Effect.sync(() => {
                const directory = path.join(isolatedBase, String(serial++));
                directories.push(directory);
                temporary.add(directory);

                return directory;
              }),
              (directory) =>
                Effect.sync(() => {
                  temporary.delete(directory);
                }),
            ),
          makeDirectory: (directory, options) =>
            Function.pipe(directory, Str.startsWith(isolatedBase))
              ? Effect.void
              : fs.makeDirectory(directory, options),
          writeFileString: (file, value, options) =>
            Function.pipe(file, Str.startsWith(isolatedBase))
              ? Effect.void
              : fs.writeFileString(file, value, options),
          exists: (file) =>
            Function.pipe(file, Str.startsWith(isolatedBase))
              ? Effect.sync(() => temporary.has(file))
              : fs.exists(file),
        };

        const spawner = ChildProcessSpawner.make((command) =>
          Effect.gen(function* () {
            expect(command._tag).toBe("StandardCommand");

            if (command._tag !== "StandardCommand") {
              return yield* Effect.die("unexpected pipeline");
            }

            yield* Effect.acquireRelease(
              Effect.sync(() => {
                held++;
              }),
              () =>
                Effect.sync(() => {
                  held--;
                }),
            );

            if (stopped) {
              yield* Deferred.succeed(interrupted, undefined);

              return yield* Effect.never;
            }

            const args = command.args;

            let output = "",
              code = 0;

            if (args.includes("--show-toplevel")) {
              output = repo;
            } else if (args.includes("--show-object-format") && args.includes("--git-common-dir")) {
              output = `${width === 40 ? "sha1" : "sha256"}\n${common}\n`;
            } else if (args.includes("config")) {
              output = "https://example.invalid/repository.git";
            } else if (args.includes("--get-url")) {
              output = "https://example.invalid/repository.git";
            } else if (args.includes("--symref")) {
              output = `ref: refs/heads/release\tHEAD\n${head}\tHEAD\n`;
            } else if (args.includes("fetch")) {
              code = fault === "fetch" ? 1 : 0;
            } else if (args.includes("--verify")) {
              // The "fetch" fault starts from a clone that lacks the commit, so the fetch runs.
              code = fault === "fetch" ? 128 : 0;
              output = head;
            } else if (args.includes("ls-tree")) {
              const file = args.at(-1);
              const commit = args[args.indexOf("ls-tree") + 2];

              if (file === ".fabrika/fabrika.toml" && fault !== "absent") {
                code = fault === "tree" ? 1 : 0;
                output =
                  fault === "type"
                    ? `040000 tree ${documentId}\t${file}\0`
                    : `100644 blob ${documentId}\t${file}\0`;
              } else if (file === "source.txt") {
                output = `100644 blob ${commit === first ? firstBlob : secondBlob}\t${file}\0`;
              }
            } else if (args.includes("cat-file")) {
              code = fault === "blob" ? 1 : 0;
              output =
                args.at(-1) === documentId
                  ? ""
                  : args.at(-1) === firstBlob
                    ? "first source"
                    : "later source";
            } else {
              return yield* Effect.die("unexpected Git operation");
            }

            const bytes = new TextEncoder().encode(output);

            return ChildProcessSpawner.makeHandle({
              pid: ChildProcessSpawner.ProcessId(1),
              exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(code)),
              exitStatus: Effect.succeed({
                _tag: "Exited",
                code: ChildProcessSpawner.ExitCode(code),
              }),
              isRunning: Effect.sync(() => held !== 0),
              kill: () => Effect.void,
              stdin: Sink.drain,
              stdout: Stream.make(bytes),
              stderr: Stream.empty,
              all: Stream.make(bytes),
              getInputFd: () => Sink.drain,
              getOutputFd: () => Stream.empty,
              unref: Effect.succeed(Effect.void),
            });
          }),
        );

        yield* withReader(
          root,
          Effect.gen(function* () {
            const service = yield* Repositories;
            const pinned = yield* service.open(repo);
            const hash = pinned.snapshot.hash;
            expect(held).toBe(0);

            for (const cell of tape) {
              // Both commits exist in this folded world; dirty bytes and HEAD move independently.
              head = cell % 2 === 0 ? second : first;
              yield* fs.writeFileString(path.join(repo, "source.txt"), `dirty ${cell}`);
              expect(text(yield* pinned.read("source.txt"))).toBe("first source");
              expect(pinned.snapshot.commit).toBe(first);
              expect(pinned.snapshot.hash).toBe(hash);
              const faults = ["fetch", "tree", "blob", "type", "absent"] as const;
              fault = faults[cell % faults.length]!;
              const result = yield* service.open(repo).pipe(Effect.exit);
              expect(Exit.isSuccess(result)).toBe(fault === "absent");

              if (Exit.isSuccess(result)) {
                expect(result.value.snapshot.text).toBeNull();
              } else {
                const reason = Option.getOrUndefined(
                  Arr.findFirst(result.cause.reasons, (reason) => reason._tag === "Fail"),
                );

                expect(reason?._tag === "Fail" && reason.error._tag).toBe("RepositoriesError");
              }

              fault = null;
              expect(held).toBe(0);

              for (const directory of directories) {
                expect(yield* trackedFs.exists(directory)).toBe(false);
              }
            }

            stopped = true;
            const fiber = yield* service.open(repo).pipe(Effect.forkScoped);
            yield* Deferred.await(interrupted);
            yield* Fiber.interrupt(fiber);
            expect(held).toBe(0);
          }),
        ).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.provideService(FileSystem.FileSystem, trackedFs),
        );
      }),
    ).pipe(Effect.provide(services)),
  { arbitrary: { seed: 119120, runs: runsFor({ fast: 20, full: 200 }) } },
);
