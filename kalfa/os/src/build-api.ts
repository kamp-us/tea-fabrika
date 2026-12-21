import { pathToFileURL } from "node:url";

import { Effect } from "effect";

import type { Resolutions } from "./build-inputs.ts";
import { readPack } from "./build-pack.ts";
import { reexportFrom, versionExport, versioned } from "./build.ts";
import { mismatch } from "./Pack.ts";

export { BuildError, buildProgram } from "./build.ts";
export { assemble } from "./build-pack.ts";

/** Use an absolute re-export because an in-memory ESM wrapper has no directory of its own. */
export const buildPack = Effect.fnUntraced(function* (source: URL, target: string) {
  // On one read-only checkout the same imports recur across native entries.
  // Each entry still checks the resolution against its own compiler graph.
  const resolutions: Resolutions = new Map();
  return yield* readPack(
    source,
    Effect.fnUntraced(function* (entry) {
      const {
        program: { version },
        inputs,
      } = yield* versioned({ entry, target }, resolutions);
      const wrapper = reexportFrom(pathToFileURL(entry).href) + versionExport(version);
      const url = "data:text/javascript;charset=utf-8," + encodeURIComponent(wrapper);
      return {
        version,
        inputs,
        load: Effect.tryPromise({ try: () => import(url), catch: mismatch }),
      };
    }),
  );
});
