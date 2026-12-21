import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { Effect } from "effect";
import { build } from "esbuild";

import { binding } from "./build-binding.ts";
import { snapshot } from "./build-snapshot.ts";

const root = dirname(import.meta.dirname);
const dist = join(root, "dist/host");
const before = snapshot();
const { plugin, versions } = await binding("package");
const hosts = [
  "index",
  "node",
  "startup",
  "bin",
  "version",
  "Bindings",
  "Inspect",
  "InstalledBindings",
];
// A single graph keeps one script registry across all the host entry points.
// The private Installed entry lets the package check read back the injected binding.
const { metafile, outputFiles } = await build({
  absWorkingDir: root,
  entryPoints: {
    ...Object.fromEntries(hosts.map((name) => [name, "src/" + name + ".ts"])),
    build: "src/build-api.ts",
  },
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

const runtime = new Set(hosts.map((name) => "dist/host/" + name + ".js"));
for (const file of runtime) {
  const output = metafile.outputs[file];
  ok(output);
  for (const item of output.imports) {
    if (!item.external) runtime.add(item.path);
    else ok(item.path !== "esbuild");
  }
}
for (const input of ["src/Installed.ts", "src/Script.ts"]) {
  equal([...runtime].filter((file) => metafile.outputs[file]?.inputs[input]).length, 1);
}
ok(!("src/build-cache.ts" in metafile.inputs));

rmSync(dist, { recursive: true, force: true });
for (const output of outputFiles) {
  mkdirSync(dirname(output.path), { recursive: true });
  writeFileSync(output.path, output.contents);
  deepStrictEqual(new Uint8Array(readFileSync(output.path)), output.contents);
}
chmodSync(join(dist, "bin.js"), 0o755);
// Load the actual consumers too. Their bindings have distinct operations.
for (const name of ["index", "node", "startup"])
  await import(pathToFileURL(join(dist, name + ".js")).href);
const packed: typeof import("./InstalledBindings.ts") = await import(
  pathToFileURL(join(dist, "InstalledBindings.js")).href
);
equal((await Effect.runPromise(packed.interpreter)).version, versions.interpreter);
deepStrictEqual(await Effect.runPromise(packed.command.install), {
  registration: "/bin/runner",
  version: versions.runner,
});
deepStrictEqual(await Effect.runPromise(packed.project.open), {
  registration: "/bin/runner",
  version: versions.startup,
});
equal(snapshot(), before);
