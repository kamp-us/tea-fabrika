// B4 (ticket 3197): on effect 4.2 a child process handle answers `exitStatus` as well as `exitCode`. Memory git's
// handle answers `Exited` with the code its command gave, for every code its commands give (0, 1 and 128 here). It
// runs on a file system in memory: memory git keeps objects, refs and the index itself, and asks the file system only
// whether a folder is there, so no disk is touched and the law runs on every pull request.
import { describe, expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as fc from "fast-check";

import * as Git from "./Git.ts";

const runs = { numRuns: runsFor({ fast: 30, full: 300 }) };

/** Every folder is there and is its own real path; nothing is read or written. */
const files = FileSystem.layerNoop({
  realPath: (path) => Effect.succeed(path),
  stat: () => Effect.succeed({} as FileSystem.File.Info),
  makeDirectory: () => Effect.void,
});

/** Memory git answers every `git`; any other command is outside this law. */
const below = Layer.succeed(
  ChildProcessSpawner.ChildProcessSpawner,
  ChildProcessSpawner.make(() => Effect.die(new Error("B4 spawns only git"))),
);

const services = Git.layerMemory.pipe(
  Layer.provide(Layer.mergeAll(files, Path.layer, Digest.layerWebCrypto, below)),
);

/** One git command in one of three folders: `init` (0), `commit` with nothing staged (1 in a repository, 128
 *  outside one) and `cat-file` of an object no store holds (128). */
const step = fc.record({
  folder: fc.constantFrom("/w/a", "/w/b", "/w/c"),
  command: fc.constantFrom(
    ["init", "--object-format=sha1", "--initial-branch=main", "."],
    ["commit", "-q", "-m", "nothing"],
    ["cat-file", "blob", "0".repeat(40)],
  ),
});

describe("B4: memory git's exit status", () => {
  it("B4: each handle answers exitStatus Exited with the code exitCode answers", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 12 }), (steps) =>
        Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

              for (const { folder, command } of steps) {
                const handle = yield* spawner.spawn(
                  ChildProcess.make("git", command, { cwd: folder }),
                );
                const code = yield* handle.exitCode;
                const status = yield* handle.exitStatus;

                expect(status).toEqual({ _tag: "Exited", code });
              }
            }),
          ).pipe(Effect.provide(services)),
        ),
      ),
      runs,
    );
  });
});
