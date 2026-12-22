import { Effect, Path } from "effect";

import { publish, reader } from "./build-cache.ts";
import { unchanged } from "./build-external.ts";
import { input } from "./build-proof.ts";
import { capture, snapshot } from "./build-snapshot.ts";
import { immediate } from "./build-sync.ts";
import { failure } from "./BuildError.ts";

const cache = Path.Path.useSync((path) =>
  path.join(import.meta.dirname, "../.turbo/installed.json"),
);
const checked = reader({
  load: Effect.flatMap(cache, immediate.readFileString),
  save: (text) => Effect.flatMap(cache, (file) => publish(file, text)),
  capture,
  snapshot,
  verify: Effect.fnUntraced(function* (files) {
    if (!(yield* unchanged(files)))
      return yield* input(new Error("Source changed during the host process"));
  }),
  derive: Effect.tryPromise({
    try: () => import("./build-installed.ts"),
    catch: (cause) => failure("build", cause),
  }).pipe(Effect.flatMap(({ derive }) => derive)),
});

export const installed = Effect.map(checked, ({ versions }) => versions);
export const inventory = Effect.map(checked, ({ files }) => files);
