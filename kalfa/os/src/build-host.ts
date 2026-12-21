import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { Effect } from "effect";
import { build } from "esbuild";

import { snapshot } from "./build-snapshot.ts";
import { installed } from "./Installed.ts";

const root = dirname(import.meta.dirname);
const dist = join(root, "dist");
const before = snapshot();
const versions = await Effect.runPromise(installed);
const hosts = ["index", "node", "startup", "bin", "version", "Installed"];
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
  plugins: [
    {
      name: "installed-versions",
      setup(plugin) {
        plugin.onLoad({ filter: /\/Installed\.ts$/ }, () => ({
          contents:
            'import {Effect} from "effect"; export const installed = Effect.succeed(Object.freeze(' +
            JSON.stringify(versions) +
            "));",
        }));
      },
    },
  ],
});

const runtime = new Set(hosts.map((name) => "dist/" + name + ".js"));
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
const packed: typeof import("./Installed.ts") = await import(
  pathToFileURL(join(dist, "Installed.js")).href
);
deepStrictEqual(await Effect.runPromise(packed.installed), versions);
equal(snapshot(), before);
