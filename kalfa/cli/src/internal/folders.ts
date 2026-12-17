/**
 * Where `kalfa` was run, and the two folders that follow from it: the repo's root and the nearest package.
 *
 * **Details**
 *
 * The walk goes up from the folder `kalfa` was run in, once. The root is the nearest folder that holds `.git` (a folder, or a file in a linked worktree), else the nearest package's folder. The package is the nearest folder that holds `package.json`, never one above the root: its direct dependencies give the subcommands.
 */
import { Effect, FileSystem, Option, Path } from "effect";

import { Refused } from "./failure.ts";

/** The folders of a run: the repo's root, the folder `kalfa` was run in, and the nearest package. */
export interface Found {
  readonly root: string;
  readonly here: string;
  /** The nearest package: its package.json's direct dependencies give the subcommands. */
  readonly package: string;
}

/** The start is refused: no folder from the run folder up to the root holds a `package.json`. */
const nowhere = () => new Refused({ reason: "no-manifest", packages: [] });

/** Walks up from `here` once: the nearest `.git` is the root, else the nearest package's folder. */
export const find = (
  here: string,
): Effect.Effect<Found, Refused, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    // A folder that cannot be looked at holds nothing: the walk goes on above it.
    const holds = (folder: string, name: string) =>
      fs.exists(path.join(folder, name)).pipe(Effect.orElseSucceed(() => false));

    // `nearest` is the nearest package met so far, from `here` up to `folder`.
    const up = (folder: string, nearest: Option.Option<string>): Effect.Effect<Found, Refused> =>
      Effect.gen(function* () {
        const met = Option.isSome(nearest)
          ? nearest
          : (yield* holds(folder, "package.json"))
            ? Option.some(folder)
            : nearest;

        if (yield* holds(folder, ".git")) {
          return yield* Option.match(met, {
            onNone: () => Effect.fail(nowhere()),
            onSome: (found) => Effect.succeed({ root: folder, here, package: found }),
          });
        }

        const above = path.dirname(folder);

        // The top of the file system with no `.git` on the way: the root is the nearest package's folder.
        return above === folder
          ? yield* Option.match(met, {
              onNone: () => Effect.fail(nowhere()),
              onSome: (found) => Effect.succeed({ root: found, here, package: found }),
            })
          : yield* up(above, met);
      });

    return yield* up(here, Option.none());
  });
