// The laws of the check that comes before an agent's worktree is opened on this computer. The Git is a stand-in that says how old it is, first in
// the folders where the worktree's own scripts look for programs.
import { expect, it } from "@effect/vitest";
import * as Worktree from "@kalfa/git/Worktree";
import { Cause, Duration, Effect, Exit } from "effect";
import * as FileSystem from "effect/FileSystem";

import type { Closed } from "./Edits.test-support.ts";
import { really, shells } from "./EditsReal.test-support.ts";
import { nowhere } from "./SessionFiles.test-support.ts";

const limit = { bytes: 1000, time: Duration.seconds(10) };

/** A folder whose `git` prints this for its version and writes down each other call, and a read that looks for programs there and in `after`. */
const standIn = Effect.fnUntraced(function* (version: string | undefined, after?: string) {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
  if (version !== undefined)
    yield* fs.writeFileString(
      folder + "/git",
      `#!/bin/sh\n[ "$1" = version ] && echo "git version ${version}" && exit 0\necho ran >>"${folder}/ran"\n`,
      { mode: 0o755 },
    );
  const tree = folder + "/tree";
  for (const name of ["objects", "refs/heads"])
    yield* fs.makeDirectory(`${tree}/.git/${name}`, { recursive: true });
  const { read } = yield* shells;
  const local = read({});
  const looksIn = [folder, ...(after === undefined ? [] : [after])].join(":");
  const there: Worktree.Read<Closed> = ([program, ...args], ...rest) =>
    local(
      [program, ...args.map((arg) => (arg.startsWith("PATH=") ? "PATH=" + looksIn : arg))],
      ...rest,
    );
  return { folder, tree, there, ran: fs.exists(folder + "/ran") };
});
type On = Effect.Success<ReturnType<typeof standIn>>;

/** Each step where the worktree is that needs the newer Git. */
const steps = {
  open: ({ there, tree }: On) =>
    Worktree.open(there, { folder: tree, commit: nowhere, seed: new Uint8Array(), limit }),
  take: ({ there, tree, folder }: On) =>
    Worktree.take(there, { folder: tree, scratch: folder, parent: nowhere, limit }),
};
const SYSTEM = "/usr/bin:/bin";

// Plants: leave the check out; only fail the read; compare the versions as text; ask the Git of the test's own `PATH`.
for (const [name, step] of Object.entries(steps))
  it.live(
    `a law that comes to \`${name}\` on a Git that is too old, or on none, ends at once with the version it needs, the one it found and the folder, though the project keeps each fault to itself and waits`,
    () =>
      Effect.gen(function* () {
        for (const [version, after] of [
          ["1.9.5", SYSTEM],
          ["2.9.0", SYSTEM],
          ["2.39.3 (Apple Git-146)", SYSTEM],
          ["2.40.1", SYSTEM],
          [undefined, undefined],
        ] as const) {
          let folder = "";
          const exit = yield* really(
            Effect.gen(function* () {
              const on = yield* standIn(version, after);
              folder = on.folder;
              yield* Effect.exit(step(on));
              return yield* Effect.never;
            }),
          ).pipe(Effect.timeout("5 seconds"), Effect.exit);
          const said = Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "";
          const found = version === undefined ? ["no Git", folder] : [version, folder + "/git."];
          for (const part of ["Git 2.41 or newer", ...found]) expect(said, version).toContain(part);
        }
      }),
    60_000,
  );

// Plants: refuse 2.41 itself; compare the versions as text; ask for the newer Git before every program.
it.live(
  "a Git that is new enough opens the worktree, and what needs no newer Git still runs on an old one",
  () =>
    really(
      Effect.gen(function* () {
        for (const version of ["2.41.0", "2.47.3", "2.100.0", "3.0.0"]) {
          const on = yield* standIn(version, SYSTEM);
          yield* steps.open(on);
          expect(yield* on.ran, version).toBe(true);
        }
        const old = yield* standIn("2.38.0", SYSTEM);
        yield* Worktree.seed(old.there, { store: old.folder, commit: nowhere, limit });
        expect(yield* old.ran).toBe(true);
        expect(yield* Worktree.strays(old.there, { folder: old.tree, limit })).toBe(false);
      }),
    ),
  60_000,
);
