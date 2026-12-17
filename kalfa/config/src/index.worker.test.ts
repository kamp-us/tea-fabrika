// Ticket 3200, kalfa/config (today's tooling): W1 of the approved plan (.kalfa/quests/3200-config-npm-PLAN.md), written
// before the code. The first outside user of the package is a Cloudflare Worker that wrangler bundles, so the root entry
// must bundle the way wrangler bundles one: esbuild, the `workerd`, `worker` and `browser` conditions, and no Node
// built-in. L1 (index.load.test.ts) holds what loading the root loads in Node; W1 holds what a Worker bundle carries.
//
// - (w1) A Worker that starts a group from snapshots bundles at all (an import of a Node module fails the build), carries
//   no command-line code (no module of `effect/cli`, `Cli.ts` or `internal/cli/`), and imports no Node module.
// - (w2) A Worker that only declares a setting carries no group machinery: no `SettingGroup.ts`, no Ajv, no TOML parser.
//   Only the package's `"sideEffects": false` lets the bundler drop a module whose exports go unused.
//
// Why no generated inputs: the law observes one thing, the repo's real module graph, and its classes are the two fixed
// Worker entries. Its plants are the ways a Worker bundle can grow back: (k) a command-line module reached from the group,
// (m) a Node module reached, (s) an unused module kept. It bundles `src/` in memory with esbuild's own call, so it starts
// no process and writes nothing.
//
// The esbuild options are wrangler's as the plan reads them; wrangler is not installed in this repo, so they are not read
// from its source.
import { createRequire } from "node:module";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "@effect/vitest";
import * as esbuild from "esbuild";

const packageDir = fileURLToPath(new URL("..", import.meta.url));

/** Bundles a Worker whose code is `code`, in the package folder, the way wrangler bundles one. */
const bundle = (code: string) =>
  esbuild.buildSync({
    stdin: { contents: code, resolveDir: packageDir, loader: "ts", sourcefile: "worker.ts" },
    absWorkingDir: packageDir,
    bundle: true,
    write: false,
    metafile: true,
    format: "esm",
    platform: "browser",
    conditions: ["workerd", "worker", "browser"],
    logLevel: "silent",
  });

/** The inputs that put bytes into the output, as absolute paths: what the Worker really carries. */
const carried = (result: ReturnType<typeof bundle>): ReadonlyArray<string> =>
  Object.values(result.metafile.outputs).flatMap((output) =>
    Object.entries(output.inputs)
      .filter(([, input]) => input.bytesInOutput > 0)
      .map(([input]) => path.resolve(packageDir, input)),
  );

/** The folder `effect/cli` lives in, as the package resolves it. */
const effectCli = path.dirname(createRequire(import.meta.url).resolve("effect/cli"));

const inPackage = (...parts: ReadonlyArray<string>) => path.join(packageDir, ...parts);

/** A package of `node_modules` in a carried path, wherever pnpm put it. */
const fromPackage = (name: string) => (file: string) =>
  file.includes(`${path.sep}node_modules${path.sep}${name}${path.sep}`);

describe("a Worker bundle of the root entry", () => {
  // Plants: (k) value-import `make` from `./internal/cli/flags.ts` in `SettingGroup.ts` and use it at load: a cli path
  // is carried; (m) put `import("node:fs/promises")` back in `internal/disk.ts`: the build fails.
  it("W1 (w1) a Worker that starts a group from snapshots bundles for workerd, carries no command-line module and imports no Node module", () => {
    const result = bundle(
      [
        'import { Setting, SettingGroup } from "./src/index.ts";',
        'import { Effect, Schema, Stream } from "effect";',
        'const port = Setting.make("instance.port", Schema.Int).pipe(Setting.withDefault(1));',
        'const Demo = SettingGroup.make("demo", port);',
        "export default { fetch: () => Effect.runPromise(Effect.gen(function* () { return yield* Demo; }).pipe(",
        "  Effect.provide(SettingGroup.layerFromSnapshots(Demo, Stream.empty)))) };",
      ].join("\n"),
    );
    const files = carried(result);
    const text = result.outputFiles.map((file) => file.text).join("\n");

    expect(files).toContain(inPackage("src", "SettingGroup.ts"));
    expect(files.filter((file) => file.startsWith(`${effectCli}${path.sep}`))).toEqual([]);
    expect(files.filter((file) => file === inPackage("src", "Cli.ts"))).toEqual([]);
    expect(
      files.filter((file) => file.startsWith(inPackage("src", "internal", "cli") + path.sep)),
    ).toEqual([]);
    expect(text.match(/\b(?:import|from)\s*\(?\s*["']node:[^"']*["']/gu) ?? []).toEqual([]);
  });

  // Plant: (s) drop `"sideEffects": false` from package.json: `SettingGroup.ts`, Ajv and the TOML parsers are carried.
  it("W1 (w2) a Worker that only declares a setting carries no SettingGroup.ts, Ajv or TOML code", () => {
    const files = carried(
      bundle(
        [
          'import { Setting } from "./src/index.ts";',
          'import { Schema } from "effect";',
          'export const port = Setting.make("instance.port", Schema.Int).pipe(Setting.withDefault(1));',
        ].join("\n"),
      ),
    );

    expect(files).toContain(inPackage("src", "Declaration.ts"));
    expect(files.filter((file) => file === inPackage("src", "SettingGroup.ts"))).toEqual([]);
    expect(files.filter(fromPackage("ajv"))).toEqual([]);
    expect(files.filter(fromPackage("toml-eslint-parser"))).toEqual([]);
    expect(files.filter(fromPackage(path.join("@decimalturn", "toml-patch")))).toEqual([]);
  });
});
