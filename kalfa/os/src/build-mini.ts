import { Effect, FileSystem, Path } from "effect";

import { binding } from "./build-binding.ts";
import { compile, failure } from "./build-compiler.ts";
import { copyPackage, writeOutput } from "./build-output.ts";
import { input, services } from "./build-proof.ts";
import { snapshot } from "./build-snapshot.ts";

const build = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const before = yield* snapshot();
  const { plugin } = yield* binding("mini");
  const destination = path.resolve(process.argv[2] ?? "dist/mini");
  const outfile = path.join(destination, "kalfa");
  const { outputFiles } = yield* compile({
    plugins: [plugin],
    entryPoints: ["src/mini-bin.ts"],
    outfile,
    platform: "node",
    target: "node26",
    format: "esm",
    bundle: true,
    external: ["ws"],
    metafile: true,
    write: false,
    banner: {
      js: 'import {createRequire as makeNodeRequire} from "node:module";const require=makeNodeRequire(import.meta.url);',
    },
  });
  if (outputFiles.length !== 1 || outputFiles[0]?.path !== outfile)
    return yield* failure("build", new Error("Unexpected mini output"));
  yield* writeOutput(outfile, outputFiles[0].contents);
  yield* fs.chmod(outfile, 0o755);
  yield* fs.writeFileString(
    path.join(destination, "package.json"),
    JSON.stringify({ private: true, type: "module" }),
  );
  const url = yield* Effect.try({ try: () => new URL(import.meta.resolve("ws")), catch: input });
  const entry = yield* path.fromFileUrl(url).pipe(Effect.mapError(input));
  yield* copyPackage(path.dirname(entry), path.join(destination, "node_modules", "ws"));
  if ((yield* snapshot()) !== before)
    return yield* input(new Error("The mini inputs changed during packaging"));
});
await Effect.runPromise(
  build.pipe(
    Effect.catchTag("PlatformError", (cause) => Effect.fail(input(cause))),
    Effect.provide(services),
  ),
);
