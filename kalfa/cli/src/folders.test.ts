// Ticket 3504, kalfa/cli (new work): F1 to F4 of the approved plan, for `find`
// (internal/folders.ts): where `kalfa` was run, which folder is the repo's root and which is the nearest package. The
// file system is a stand-in whose `exists` reads a generated tree (folders.test-support.ts), so the laws run on every pull
// request.
//
// What the code does, as these laws hold it to (the plan's "The answer" and "The shape"):
// - The root is the nearest folder at or above the run folder that holds `.git`; with none, it is the nearest package's
//   folder.
// - The package is the nearest folder at or above the run folder, never above the root, that holds `package.json`.
// - With no package from the run folder up to the root, the start is refused as `no-manifest`, and its message names no
//   path.
// - Run at the root, the root, the run folder and the package are one folder.
//
// Each law applies every class of tree (a) to (f) to each path it draws, and fails when a class was not reached.
import { expect, it } from "@effect/vitest";
import { Effect, Exit } from "effect";

import {
  classes,
  CLASS_IDS,
  layer,
  model,
  paths,
  Walk,
  type Tree,
} from "./folders.test-support.ts";
import { find } from "./internal/folders.ts";

const check = { arbitrary: { seed: 119120, runs: 100 } };

/** What `find` answers for a tree, run in its last folder. */
const found = (tree: Tree) =>
  Effect.exit(find(paths(tree).at(-1) ?? "/top")).pipe(Effect.provide(layer(tree)));

const reachedAll = (reached: ReadonlySet<string>) => CLASS_IDS.filter((id) => !reached.has(id));

// F1. Plants: take the farthest `.git`: red on (b); stop at the first `package.json` as the root: red on (a), (b) and (d).
it.effect.prop(
  "F1: the root is the nearest folder at or above the run folder that holds .git, else the nearest package's folder",
  { draw: Walk },
  ({ draw }) =>
    Effect.gen(function* () {
      const reached = new Set<string>();

      for (const tree of classes(draw)) {
        reached.add(tree.id);

        const wanted = model(tree);
        const exit = yield* found(tree);

        if (wanted === undefined) {
          expect(Exit.isFailure(exit), tree.id).toBe(true);
        } else {
          expect(Exit.isSuccess(exit) ? exit.value.root : undefined, tree.id).toBe(wanted.root);
        }
      }

      expect(reachedAll(reached)).toEqual([]);
    }),
  check,
);

// F2. Plants: always the root's `package.json`, as today: red on (c); walk past the root: red on (d).
it.effect.prop(
  "F2: the package is the nearest folder at or above the run folder, never above the root, that holds package.json, and the run folder is the one asked",
  { draw: Walk },
  ({ draw }) =>
    Effect.gen(function* () {
      const reached = new Set<string>();

      for (const tree of classes(draw)) {
        reached.add(tree.id);

        const wanted = model(tree);
        const exit = yield* found(tree);

        if (wanted === undefined) {
          expect(
            Exit.isFailure(exit),
            `${tree.id}: no package from the run folder up to the root`,
          ).toBe(true);
        } else {
          expect(Exit.isSuccess(exit) ? exit.value : undefined, tree.id).toEqual(wanted);
        }
      }

      expect(reachedAll(reached)).toEqual([]);
    }),
  check,
);

// F3. Plant: fall back to the root folder when no package is found: the start is not refused, red.
it.effect.prop(
  "F3: no package.json from the run folder up to the root refuses the start as no-manifest, and the message names no path",
  { draw: Walk },
  ({ draw }) =>
    Effect.gen(function* () {
      let refused = 0;

      for (const tree of classes(draw)) {
        const exit = yield* found(tree);

        if (model(tree) === undefined) {
          refused += 1;

          const error = Exit.isFailure(exit)
            ? exit.cause.reasons.flatMap((r) => (r._tag === "Fail" ? [r.error] : []))[0]
            : undefined;

          expect(error?.reason, tree.id).toBe("no-manifest");
          expect(error?.packages, tree.id).toEqual([]);
          expect(error?.message, tree.id).not.toContain("/");
        }
      }

      // The class (d) is always refused, so every draw reaches a refusal.
      expect(refused).toBeGreaterThan(0);
    }),
  check,
);

// F4. Plant: let the run folder default to the package folder: red when it is not the same folder.
it.effect.prop(
  "F4: run at the root, find gives the root, the run folder and the package as that one folder",
  { draw: Walk },
  ({ draw }) =>
    Effect.gen(function* () {
      const tree = classes(draw).find((each) => each.id === "f");
      const here = tree === undefined ? "/top" : (paths(tree).at(-1) ?? "/top");
      const exit = yield* tree === undefined ? Effect.exit(Effect.die("no tree")) : found(tree);

      expect(Exit.isSuccess(exit) ? exit.value : undefined).toEqual({
        root: here,
        here,
        package: here,
      });
    }),
  check,
);
