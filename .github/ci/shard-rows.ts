// Today's CI, about next/ and Kalfa test files: the files Vitest selects for the legs. No row of a
// timing table is checked against them: CI keeps its own timings in the Actions cache (shard-cache.mjs),
// and the rows in git are only the seed for a cold cache, so a renamed file never asks for an edit.
import { relative } from "node:path";
import { Effect, Schema } from "effect";
import { createVitest } from "vitest/node";
import { projects } from "../../vitest.config.ts";

/** Vitest could not start, select or close: the check's own failure, with Vitest's error as its cause. */
class VitestFailure extends Schema.TaggedError<VitestFailure, { readonly brand: unique symbol }>()("VitestFailure", {
  cause: Schema.Defect(),
}) {}

/** One call of Vitest's Promise API, as `Effect.tryPromise` in its object form. */
const vitestCall = <A>(run: () => PromiseLike<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => VitestFailure.make({ cause }) });

/**
 * Test files under `root` as Vitest itself selects them from one project's `include` and
 * `exclude`, read on each call, in path order. A glob of our own drifted from Vitest's twice
 * (`dist`, then dot folders), so Vitest does the selecting.
 */
const selected = Effect.fnUntraced(function* (root: string, name: string) {
  const project = projects.find((each) => each.test.name === name);

  if (project === undefined) {
    return yield* Effect.die(new Error(`shard-rows: vitest.config.ts has no project ${name}`));
  }

  const { include, exclude } = project.test;

  return yield* Effect.acquireUseRelease(
    vitestCall(() => createVitest("test", { root, config: false, watch: false, include, exclude })),
    (vitest) =>
      vitestCall(() => vitest.globTestSpecifications()).pipe(
        Effect.map((specs) => specs.map((spec) => relative(vitest.config.root, spec.moduleId)).toSorted()),
      ),
    (vitest) => vitestCall(() => vitest.close()).pipe(Effect.orDie),
  );
});

/**
 * next/'s vitest-leg files: the `next` project, which pull requests and the merge queue run, and
 * `next-integration`, which the schedule runs beside it (a test that needs a real resource runs only in main's full run). A Promise, since the tests and this
 * file's own check await it.
 */
export const nextFiles = (root: string) =>
  Effect.runPromise(
    Effect.all([selected(root, "next"), selected(root, "next-integration")], { concurrency: 1 }).pipe(
      Effect.map(([plain, integration]) => [...plain, ...integration].toSorted()),
    ),
  );

/**
 * One project's test files, as a Promise: the `next` project alone is what the size step lists on a
 * pull request (`vitest list --project next`), where `nextFiles` also holds `next-integration`.
 */
export const projectFiles = (root: string, name: string) => Effect.runPromise(selected(root, name));

/** next/'s visual files, the `next-visual` project: the end-to-end legs run them. */
export const visualFiles = (root: string) => Effect.runPromise(selected(root, "next-visual"));
