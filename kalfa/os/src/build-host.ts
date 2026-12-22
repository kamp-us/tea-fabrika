import { Effect, FileSystem, Path } from "effect";

import os from "../package.json" with { type: "json" };
import { binding } from "./build-binding.ts";
import { compile, failure, type Build } from "./build-compiler.ts";
import { loadModule, writeOutput } from "./build-output.ts";
import { input, services } from "./build-proof.ts";
import { snapshot } from "./build-snapshot.ts";

const invalid = (message: string) => failure("build", new Error(message));

const entries = Effect.gen(function* () {
  const path = yield* Path.Path;
  const sources: Record<string, string> = {
    [os.publishConfig.bin.kalfa]: os.bin.kalfa,
    "./dist/host/InstalledBindings.js": "./src/InstalledBindings.ts",
  };
  const runtime = new Set<string>();
  const published = Object.entries(os.publishConfig.exports);
  if (published.length !== Object.keys(os.exports).length)
    return yield* invalid("Missing package exports");
  for (const [key, output] of published) {
    const source = Object.entries(os.exports).find(([name]) => name === key)?.[1];
    if (typeof output === "string") {
      if (key !== "./package.json" || source !== output)
        return yield* invalid("Unpaired JSON export");
      continue;
    }
    if (!source || output.types !== source || output.default in sources)
      return yield* invalid("Unpaired package export");
    sources[output.default] = source;
    if (key !== "./build") runtime.add(path.normalize(output.default));
  }
  const entryPoints = Object.fromEntries(
    Object.entries(sources).map(([out, source]) => [path.basename(out, ".js"), source]),
  );
  return { sources, runtime, entryPoints };
});

const verify = Effect.fnUntraced(function* (
  metafile: Build["metafile"],
  { sources, runtime }: Effect.Success<typeof entries>,
) {
  const path = yield* Path.Path;
  for (const [out, source] of Object.entries(sources)) {
    if (metafile.outputs[path.normalize(out)]?.entryPoint !== path.normalize(source))
      return yield* invalid("Missing host entry: " + out);
  }
  const reachable = new Set([
    ...runtime,
    "dist/host/InstalledBindings.js",
    path.normalize(os.publishConfig.bin.kalfa),
  ]);
  for (const file of reachable) {
    const output = metafile.outputs[file];
    if (!output) return yield* invalid("Missing runtime chunk");
    for (const item of output.imports) {
      if (!item.external) reachable.add(item.path);
      else if (item.path === "esbuild") return yield* invalid("Compiler in runtime");
    }
  }
  for (const source of ["src/Installed.ts", "src/Script.ts"]) {
    if ([...reachable].filter((file) => metafile.outputs[file]?.inputs[source]).length !== 1)
      return yield* invalid("Expected one shared " + source);
  }
  for (const source of ["src/build-cache.ts", "src/build-snapshot.ts", "src/build-installed.ts"]) {
    if (source in metafile.inputs) return yield* invalid("Source reader in package");
  }
});

const build = Effect.gen(function* () {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const root = path.dirname(import.meta.dirname);
  const dist = path.join(root, "dist/host");
  const before = yield* snapshot();
  const { plugin, versions } = yield* binding("package");
  const targets = yield* entries;
  // A single graph keeps one script registry across the host entry points.
  const { metafile, outputFiles } = yield* compile({
    absWorkingDir: root,
    entryPoints: targets.entryPoints,
    bundle: true,
    platform: "node",
    target: "node26",
    packages: "external",
    format: "esm",
    splitting: true,
    metafile: true,
    outdir: dist,
    write: false,
    plugins: [plugin],
  });
  yield* verify(metafile, targets);
  yield* fs.remove(dist, { recursive: true, force: true });
  for (const output of outputFiles) yield* writeOutput(output.path, output.contents);
  yield* fs.chmod(path.join(root, os.publishConfig.bin.kalfa), 0o755);
  for (const file of targets.runtime) yield* loadModule(path.join(root, file));
  const packed: typeof import("./InstalledBindings.ts") = yield* loadModule(
    path.join(dist, "InstalledBindings.js"),
  );
  const interpreter = yield* packed.interpreter;
  const runner = yield* packed.command.install;
  const startup = yield* packed.project.open;
  if (
    interpreter.version !== versions.interpreter ||
    runner.registration !== "/bin/runner" ||
    runner.version !== versions.runner ||
    startup.registration !== "/bin/runner" ||
    startup.version !== versions.startup
  )
    return yield* invalid("Unexpected packaged versions");
  if ((yield* snapshot()) !== before)
    return yield* input(new Error("Host inputs changed during packaging"));
});
await Effect.runPromise(
  build.pipe(
    Effect.catchTag("PlatformError", (cause) => Effect.fail(input(cause))),
    Effect.provide(services),
  ),
);
