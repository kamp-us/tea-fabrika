import { chmod, cp, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

import { binding } from "./build-binding.ts";
import { snapshot } from "./build-snapshot.ts";

const before = snapshot();
const { plugin } = await binding("mini");
const destination = process.argv[2] ?? "dist/mini";
await mkdir(destination, { recursive: true });
const outfile = join(destination, "kalfa");
await build({
  plugins: [plugin],
  entryPoints: ["src/mini-bin.ts"],
  outfile,
  platform: "node",
  target: "node26",
  format: "esm",
  bundle: true,
  external: ["ws"],
  banner: {
    js: 'import {createRequire as makeNodeRequire} from "node:module";const require=makeNodeRequire(import.meta.url);',
  },
});
await chmod(outfile, 0o755);
await writeFile(
  join(destination, "package.json"),
  JSON.stringify({ private: true, type: "module" }),
);
await cp(
  dirname(fileURLToPath(import.meta.resolve("ws"))),
  join(destination, "node_modules", "ws"),
  { recursive: true, dereference: true },
);

if (snapshot() !== before) throw new Error("The mini inputs changed during packaging");
