// T878, fabrika/, L14–L16. An open fetches on a miss, including when a blobless clone lacks a reused
// settings blob. L14 and L15 use memory git at every depth and real git at `full` (0535). The
// blobless scenarios need real git. These laws make temp folders, so they are `.integration.` (0584).
import { describe, expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Redacted from "effect/Redacted";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as Tracer from "effect/Tracer";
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

const fetchRuns = { ...runs, numRuns: runsFor({ fast: 20, full: 200 }) };

const missingRuns = { ...runs, numRuns: runsFor({ fast: 10, full: 100 }) };

// Fixture, then for each of four moves: at most four commands, two checks, one open, and the check
// after it. An open counts twelve, as in test-support, for CI headroom.
const fetchGitCommands = 6 + 4 * (4 + 2 + 12 + 1);

// Fixture, add/commit/push, one ls-tree, one open of twelve, doubled: each run builds a whole fixture
// for one open, so it spends more per command than the laws that open many times.
const missingGitCommands = 2 * (6 + 3 + 1 + 12);

const settings = ".fabrika/fabrika.toml";

/** The git verb of one command line: the first word after the global flags and `-c` pairs. */
const verb = (args: ReadonlyArray<string>) => {
  let n = 0;

  while (n < args.length && (args[n] === "-c" || args[n]!.startsWith("-"))) {
    n += args[n] === "-c" ? 2 : 1;
  }

  return args[n] ?? "";
};

/** Passes every command to `below`, and records the verb of each git command it starts. */
const recording = (
  below: ChildProcessSpawner.ChildProcessSpawner["Service"],
  verbs: Array<string>,
) =>
  ChildProcessSpawner.make((command) => {
    if (command._tag === "StandardCommand" && command.command === "git") {
      verbs.push(verb(Arr.filter(command.args, Predicate.isString)));
    }

    return below.spawn(command);
  });

/** Whether the clone at `cwd` holds the commit `id`, asked of git itself through the fixture's spawner. */
const holds = Effect.fnUntraced(function* (cwd: string, id: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const code = yield* spawner.exitCode(
    ChildProcess.make("git", ["rev-parse", "--verify", `${id}^{commit}`], {
      cwd,
      extendEnv: true,
      env: { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
    }),
  );

  return code === 0;
});

/** The blob id the commit at HEAD of `cwd` holds for the settings file. */
const settingsBlob = Effect.fnUntraced(function* (cwd: string) {
  const listed = yield* git(cwd, ["ls-tree", "-z", "HEAD", "--", settings]);

  return /^100644 blob ([0-9a-f]+)\t/.exec(listed)?.[1] ?? "";
});

/** What a reason's redacted cause holds. */
const unredacted = (cause: unknown) => (Redacted.isRedacted(cause) ? Redacted.value(cause) : cause);

const moves = fc.constantFrom("held", "pushedElsewhere", "pushedHere", "forcedBack", "removed");

describe.each(GitLaws.gits)("T878 fetch on a miss, $name git", (layer) => {
  it(
    "L14: an open pins the commit the origin advertises now, fetches exactly when the clone lacks it, and runs one command per job",
    () =>
      fc.assert(
        fc.asyncProperty(
          fc.constantFrom("sha1" as const, "sha256" as const),
          fc.array(moves, { minLength: 1, maxLength: 4 }),
          async (format, tape) =>
            Effect.runPromise(
              Effect.scoped(
                Effect.gen(function* () {
                  const f = yield* fixture(format, "release");
                  const below = yield* ChildProcessSpawner.ChildProcessSpawner;
                  let text: string | null = 'fabrika-version = "0.0.0"\n';

                  // A second clone that commits and pushes, so the selected clone lacks what it made.
                  const elsewhere = Effect.fnUntraced(function* (n: number, body: string | null) {
                    const other = f.path.join(f.root, `elsewhere-${n}`);
                    yield* git(f.root, ["clone", f.origin, other]);

                    if (body === null) {
                      yield* f.fs.remove(f.path.join(other, settings), { force: true });
                    } else {
                      yield* f.fs.makeDirectory(f.path.join(other, ".fabrika"), {
                        recursive: true,
                      });
                      yield* f.fs.writeFileString(f.path.join(other, settings), body);
                    }

                    yield* git(other, ["add", "-A"]);
                    yield* git(other, ["commit", "-q", "--allow-empty", "-m", `elsewhere ${n}`]);
                    yield* git(other, ["push", "origin", f.branch]);
                  });

                  for (const [n, move] of tape.entries()) {
                    if (move === "pushedElsewhere") {
                      text = `elsewhere = ${n}\n`;
                      yield* elsewhere(n, text);
                    } else if (move === "removed") {
                      text = null;
                      yield* elsewhere(n, text);
                    } else if (move === "pushedHere") {
                      text = `here = ${n}\n`;
                      yield* f.fs.makeDirectory(f.path.join(f.repo, ".fabrika"), {
                        recursive: true,
                      });
                      yield* f.fs.writeFileString(f.path.join(f.repo, settings), text);
                      yield* git(f.repo, ["add", "-A"]);
                      yield* git(f.repo, ["commit", "-q", "--allow-empty", "-m", `here ${n}`]);
                      yield* git(f.repo, ["push", "--force", "origin", f.branch]);
                    } else if (move === "forcedBack") {
                      // The origin goes back to the first commit, which the clone holds. Then the clone's branch
                      // moves ahead without a push, so its HEAD is not what the origin advertises.
                      text = 'fabrika-version = "0.0.0"\n';
                      yield* git(f.repo, ["checkout", "--force", "--detach", f.commit]);
                      yield* git(f.repo, ["checkout", "--force", "-B", f.branch]);
                      yield* git(f.repo, ["push", "--force", "origin", f.branch]);
                      yield* git(f.repo, ["commit", "-q", "--allow-empty", "-m", `ahead ${n}`]);
                    }

                    const tip = yield* git(f.origin, ["rev-parse", "HEAD"]);
                    const held = yield* holds(f.repo, tip);
                    const verbs: Array<string> = [];
                    const spans: Array<Tracer.NativeSpan> = [];

                    const tracer = Tracer.make({
                      span: (options) => {
                        const span = new Tracer.NativeSpan(options);
                        spans.push(span);

                        return span;
                      },
                    });

                    const opened = yield* withReader(
                      f.person,
                      Repositories.use((service) => service.open(f.repo)),
                    ).pipe(
                      Effect.provideService(
                        ChildProcessSpawner.ChildProcessSpawner,
                        recording(below, verbs),
                      ),
                      Effect.withTracer(tracer),
                    );

                    expect(opened.snapshot.commit).toBe(tip);
                    expect(opened.snapshot.text).toBe(text);
                    expect(verbs).toEqual([
                      "rev-parse",
                      "rev-parse",
                      "config",
                      "ls-remote",
                      "ls-remote",
                      "rev-parse",
                      ...(held ? [] : ["fetch", "rev-parse"]),
                      "ls-tree",
                      ...(text === null ? [] : ["cat-file"]),
                    ]);
                    expect(yield* holds(f.repo, tip)).toBe(true);
                    // The open's span says whether it fetched, so a slow open can be told apart.
                    expect(
                      Arr.map(
                        Arr.filter(spans, (span) => span.name === "repositories.open"),
                        (span) => span.attributes.get("fetched"),
                      ),
                    ).toEqual([!held]);
                  }
                }),
              ).pipe(Effect.provide(layer.services)),
            ),
        ),
        fetchRuns,
      ),
    fetchRuns.numRuns * fetchGitCommands * gitCommandBudget,
  );

  it(
    "L15: an open whose settings blob cannot be read refuses with ReadFailed, and its cause names that blob",
    () =>
      fc.assert(
        fc.asyncProperty(
          fc.constantFrom("sha1" as const, "sha256" as const),
          fc.stringMatching(/^[a-z0-9 ="\n]{0,40}$/),
          async (format, body) =>
            Effect.runPromise(
              Effect.scoped(
                Effect.gen(function* () {
                  const f = yield* fixture(format, "release");
                  yield* f.fs.writeFileString(f.path.join(f.repo, settings), body);
                  yield* git(f.repo, ["add", "-A"]);
                  yield* git(f.repo, ["commit", "-q", "--allow-empty", "-m", "generated settings"]);
                  yield* git(f.repo, ["push", "origin", f.branch]);
                  const blob = yield* settingsBlob(f.repo);
                  expect(blob).not.toBe("");
                  const below = yield* ChildProcessSpawner.ChildProcessSpawner;

                  // The clone lacks the blob: git answers its read as it answers a missing object.
                  const missing = ChildProcessSpawner.make((command) => {
                    if (
                      command._tag !== "StandardCommand" ||
                      !command.args.includes("cat-file") ||
                      command.args.at(-1) !== blob
                    ) {
                      return below.spawn(command);
                    }

                    const errors = new TextEncoder().encode(
                      `fatal: git cat-file ${blob}: bad file\n`,
                    );

                    return Effect.succeed(
                      ChildProcessSpawner.makeHandle({
                        pid: ChildProcessSpawner.ProcessId(1),
                        exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(128)),
                        exitStatus: Effect.succeed({
                          _tag: "Exited",
                          code: ChildProcessSpawner.ExitCode(128),
                        }),
                        isRunning: Effect.succeed(false),
                        kill: () => Effect.void,
                        stdin: Sink.drain,
                        stdout: Stream.empty,
                        stderr: Stream.make(errors),
                        all: Stream.make(errors),
                        getInputFd: () => Sink.drain,
                        getOutputFd: () => Stream.empty,
                        unref: Effect.succeed(Effect.void),
                      }),
                    );
                  });

                  const exit = yield* withReader(
                    f.person,
                    Repositories.use((service) => service.open(f.repo)),
                  ).pipe(
                    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, missing),
                    Effect.exit,
                  );

                  expect(Exit.isFailure(exit)).toBe(true);

                  if (Exit.isFailure(exit)) {
                    const fail = Option.getOrUndefined(
                      Arr.findFirst(exit.cause.reasons, (r) => r._tag === "Fail"),
                    );
                    const reason = fail?._tag === "Fail" ? fail.error.reason : undefined;
                    expect(reason?._tag).toBe("ReadFailed");
                    expect(
                      reason === undefined ? undefined : unredacted(reason.cause),
                    ).toMatchObject({
                      object: blob,
                    });
                  }
                }),
              ).pipe(Effect.provide(layer.services)),
            ),
        ),
        missingRuns,
      ),
    missingRuns.numRuns * missingGitCommands * gitCommandBudget,
  );
});

describe("T878 a blob-less partial clone, real git", () => {
  it.runIf(GitLaws.realOnly)(
    "L15 scenario: an open of a blob-less partial clone refuses with ReadFailed, and its cause names the settings blob",
    () =>
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const f = yield* fixture("sha1", "release");
            const partial = f.path.join(f.root, "partial");
            yield* git(f.origin, ["config", "uploadpack.allowFilter", "true"]);
            yield* git(f.root, [
              "clone",
              "--filter=blob:none",
              "--no-checkout",
              `file://${f.origin}`,
              partial,
            ]);
            const blob = yield* settingsBlob(f.repo);
            expect(blob).not.toBe("");

            const exit = yield* withReader(
              f.person,
              Repositories.use((service) => service.open(partial)),
            ).pipe(Effect.exit);

            expect(Exit.isFailure(exit)).toBe(true);

            if (Exit.isFailure(exit)) {
              const fail = Option.getOrUndefined(
                Arr.findFirst(exit.cause.reasons, (r) => r._tag === "Fail"),
              );
              const reason = fail?._tag === "Fail" ? fail.error.reason : undefined;
              expect(reason?._tag).toBe("ReadFailed");
              expect(reason === undefined ? undefined : unredacted(reason.cause)).toMatchObject({
                object: blob,
              });
            }
          }),
        ).pipe(Effect.provide(GitLaws.gits.at(-1)!.services)),
      ),
    60_000,
  );

  it.effect.runIf(GitLaws.realOnly)(
    "L16 scenario: a blobless miss pins the advertised commit and reads reused settings without moving refs or populating the checkout",
    () =>
      Effect.gen(function* () {
        const f = yield* fixture("sha1", "release");
        const partial = f.path.join(f.root, "partial");
        const origin = (yield* f.path.toFileUrl(f.origin)).href;
        const text = yield* f.fs.readFileString(f.path.join(f.repo, settings));
        const blob = yield* settingsBlob(f.repo);
        expect(blob).not.toBe("");

        yield* git(f.origin, ["config", "uploadpack.allowFilter", "true"]);
        yield* git(f.root, ["clone", "--filter=blob:none", "--no-checkout", origin, partial]);
        yield* f.fs.writeFileString(f.path.join(f.repo, "source.txt"), "advanced source\n");
        yield* git(f.repo, ["commit", "-qam", "advance only the source"]);
        yield* git(f.repo, ["push", origin, f.branch]);
        const advertised = yield* git(f.origin, ["rev-parse", "HEAD"]);
        expect(yield* settingsBlob(f.repo)).toBe(blob);

        // Do not let lazy fetching fill the very object this fixture is missing.
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const probe = (args: ReadonlyArray<string>) =>
          ChildProcess.make("git", [...args], {
            cwd: partial,
            extendEnv: true,
            env: { GIT_ALLOW_PROTOCOL: "" },
          });
        expect(
          yield* spawner.exitCode(probe(["rev-parse", "--verify", `${advertised}^{commit}`])),
        ).not.toBe(0);
        const objects = yield* spawner.string(
          probe(["rev-list", "--objects", "--missing=print", "HEAD"]),
        );
        expect(objects.split("\n")).toContain(`?${blob}`);

        const symbolicHead = ["symbolic-ref", "HEAD"];
        const resolvedHead = ["rev-parse", "HEAD"];
        const trackingRefs = [
          "for-each-ref",
          "--format=%(refname) %(objectname) %(symref)",
          "refs/remotes/origin/",
        ];
        const beforeSymbolic = yield* git(partial, symbolicHead);
        const beforeResolved = yield* git(partial, resolvedHead);
        const beforeTracking = yield* git(partial, trackingRefs);
        const index = f.path.join(partial, ".git", "index");
        expect(yield* f.fs.readDirectory(partial)).toEqual([".git"]);
        expect(yield* f.fs.exists(index)).toBe(false);

        const opened = yield* withReader(
          f.person,
          Repositories.use((service) => service.open(partial)),
        );

        expect(opened.snapshot.commit, "pinned commit").toBe(advertised);
        expect(opened.snapshot.text, "settings text").toBe(text);
        expect(yield* git(partial, symbolicHead), "symbolic HEAD").toBe(beforeSymbolic);
        expect(yield* git(partial, resolvedHead), "resolved HEAD").toBe(beforeResolved);
        expect(yield* git(partial, trackingRefs), "origin tracking refs").toBe(beforeTracking);
        expect(yield* f.fs.readDirectory(partial), "checkout entries").toEqual([".git"]);
        expect(yield* f.fs.exists(index), "index exists").toBe(false);
      }).pipe(Effect.provide(GitLaws.gits.at(-1)!.services)),
  );
});
