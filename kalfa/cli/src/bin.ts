#!/usr/bin/env node
/**
 * The edge: runs `kalfa` from the folder it is called in, on Node's platform.
 *
 * **Details**
 *
 * The repo's root is the nearest folder at or above the folder it is called in that holds `.git`, and `kalfa` reads the `package.json` of the nearest package between the two. Every subcommand starts in the root, and is told the folder `kalfa` was called in. A `kalfa` that is not the one the repo installed hands the run to that one, with the same arguments, and ends with its exit code; `--skip-infer` as the first argument, or `KALFA_SKIP_INFER` set, runs this copy instead. Both variables, and `KALFA_HERE` that a deferred copy is started with, are taken out of the environment once read, so a `kalfa` that a subcommand starts finds its own folders. The exit code is `main`'s, and an exit that is not a success ends 2. Both standard streams are written out before the process exits: Effect's `runMain` calls `process.exit` at once for a code that is not 0, and a pipe may still hold output that has not been read. A reader that closes early, as in `kalfa --help | head -n 1`, is the reader's business: the write to its closed pipe is ignored and the run keeps its own exit code. Any other error of a standard stream ends the run as a failure.
 */
import { findPackageJSON } from "node:module"; // edge: the folder this copy runs from, as Node itself resolves it

import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Effect, Exit, Layer, Predicate } from "effect";

import { decide, own, route } from "./internal/copy.ts";
import { entry } from "./internal/entry.ts";
import { layerNode, Packages } from "./internal/packages.ts";
import { main } from "./internal/run.ts";

export const run = () => {
  const started = entry(process.argv.slice(2), process.env, process.cwd());

  // Read once: a `kalfa` that a subcommand starts, in another folder, finds its own.
  delete process.env.KALFA_HERE;
  delete process.env.KALFA_SKIP_INFER;

  const platform = Layer.provideMerge(layerNode(started.here), NodeServices.layer);

  // A stream that failed for a reason other than a closed reader: the run goes on, and ends 2.
  let broken = false;

  for (const stream of [process.stdout, process.stderr]) {
    stream.on("error", (error) => {
      if (!(Predicate.hasProperty(error, "code") && error.code === "EPIPE")) {
        broken = true;
      }
    });
  }

  // Every subcommand starts in the repo's root, so a relative path and a child process begin there.
  const runHere = Effect.gen(function* () {
    const { folders } = yield* Packages;

    yield* Effect.sync(() => process.chdir(folders.root));

    return yield* main(started.args);
  });

  const program = Effect.gen(function* () {
    const packages = yield* Packages;

    const nearest = yield* packages.copy;
    // The running copy's folder is told as an installed copy's is, so a copy that is the repo's own is never handed its own run.
    const folder = yield* own(findPackageJSON(import.meta.url), import.meta.dirname);

    return yield* route(decide({ skip: started.skip, own: folder, nearest }), {
      args: started.args,
      found: packages.folders,
      here: runHere,
    });
  });

  NodeRuntime.runMain(Effect.provide(program, platform), {
    disableErrorReporting: true,
    teardown: (exit, onExit) => {
      const code =
        Exit.isSuccess(exit) && Predicate.isNumber(exit.value) && !broken ? exit.value : 2;

      // An empty write ends when everything before it is written, so each callback runs after that stream is whole.
      process.stdout.write("", () => process.stderr.write("", () => onExit(code)));
    },
  });
};

if (import.meta.main) {
  run();
}
