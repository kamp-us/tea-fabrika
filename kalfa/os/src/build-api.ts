import { pathToFileURL } from "node:url";

import { Effect } from "effect";

import type { Resolutions } from "./build-inputs.ts";
import { assemble, readFiles, reserve } from "./build-pack.ts";
import { bindings, companion } from "./build-states.ts";
import { reexportFrom, versionExport, versioned } from "./build.ts";
import { remember } from "./BuiltProof.ts";
import { mismatch } from "./Pack.ts";

export { BuildError, buildProgram } from "./build.ts";
export { assemble } from "./build-pack.ts";

/**
 * Compile a pack's programs to plain data, which another process on the same checkout can load. The files must not
 * change in between. Use an absolute re-export because an in-memory ESM wrapper has no directory of its own.
 */
export const compilePack = Effect.fnUntraced(function* (source: URL, target: string) {
  // On one read-only checkout the same imports recur across native entries.
  // Each entry still checks the resolution against its own compiler graph.
  const resolutions: Resolutions = new Map();
  return yield* readFiles(
    source,
    Effect.fnUntraced(function* (entry) {
      const {
        program: { version },
        inputs,
      } = yield* versioned({ entry, target }, resolutions);
      const source = pathToFileURL(entry).href;
      const url = (text: string) =>
        "data:text/javascript;charset=utf-8," + encodeURIComponent(text);
      const wrapper = url(reexportFrom(source) + versionExport(version));
      // Unsupported entries still install normally. Only a proved build may
      // replace a service that has already written state.
      const names = yield* bindings(entry, inputs).pipe(
        Effect.catch(() => Effect.succeed(undefined)),
      );
      const proof = names && url(companion(source, version, names));
      return { version, inputs, wrapper, proof };
    }),
  );
});
export type CompiledPack = Effect.Success<ReturnType<typeof compilePack>>;

/** Load the programs of a compiled pack in this process. */
export const loadPack = Effect.fnUntraced(function* ({ name, files }: CompiledPack) {
  for (const file of files) if ("inputs" in file) yield* reserve(file);
  return yield* assemble(
    name,
    files.map((file) => {
      if ("bytes" in file) return file;
      const { path, version, wrapper, proof } = file;
      const load = Effect.tryPromise({
        try: async () => {
          const pair = await import(wrapper);
          if (proof) {
            const checked = await import(proof);
            remember(load, checked, checked.states);
          }
          return pair;
        },
        catch: mismatch,
      });
      return { path, version, load };
    }),
  );
});

export const buildPack = (source: URL, target: string) =>
  Effect.flatMap(compilePack(source, target), loadPack);
