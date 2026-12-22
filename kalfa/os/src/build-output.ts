import { cp } from "node:fs/promises";

import { Effect, FileSystem, Path } from "effect";

import { input } from "./build-proof.ts";
import { failure } from "./BuildError.ts";

// FileSystem.copy preserves links. The mini must own the whole ws tree.
export const copyPackage = (source: string, destination: string) =>
  Effect.tryPromise({
    try: () => cp(source, destination, { recursive: true, dereference: true }),
    catch: input,
  });

export const loadModule = Effect.fnUntraced(function* (file: string) {
  const path = yield* Path.Path;
  const url = yield* path.toFileUrl(file).pipe(Effect.mapError(input));
  return yield* Effect.tryPromise({
    try: () => import(url.href),
    catch: (cause) => failure("build", cause),
  });
});

export const writeOutput = Effect.fnUntraced(function* (file: string, bytes: Uint8Array) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(path.dirname(file), { recursive: true });
  yield* fs.writeFile(file, bytes);
  const written = yield* fs.readFile(file);
  if (written.length !== bytes.length || !written.every((byte, i) => byte === bytes[i]))
    return yield* failure("build", new Error("Output differs from compiler bytes"));
});
