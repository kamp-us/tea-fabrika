import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { checkout, depth, packageJson, services, word } from "./build.test-support.ts";

const { buildPack, compilePack, loadPack }: typeof import("./build-api.ts") = createRequire(
  import.meta.url,
)("./build-api.ts");

it.effect.prop(
  "P8 the native build refuses malformed exports and links and versions scripts by content",
  { name: word },
  ({ name }) =>
    Effect.gen(function* () {
      const tree = yield* checkout(name);
      const directory = tree.file("sample");
      const path = "sample/" + name;
      const entry = path + ".fab.ts";
      const source = pathToFileURL(directory);
      const build = buildPack(source, "es2022");
      yield* tree.write(entry, "export const declaration = {}; export const implementation = {};");
      yield* Effect.flip(build);
      yield* tree.write(entry, "export const declaration = {};");
      yield* Effect.flip(build);
      yield* tree.fs.remove(tree.file(entry));
      yield* tree.write(path + ".fab", "from . use helper");
      yield* tree.write("sample/dist/bad.fab", "from");
      yield* tree.write("sample/helper.ts", "throw new Error()");
      const before = yield* build;
      yield* tree.write(path + ".fab", "from . use helper\n");
      expect((yield* build).changes.at(-1)?.entry.id).not.toBe(before.changes.at(-1)?.entry.id);
      yield* tree.write("outside.fab", "from . use unrelated");
      yield* tree.fs.symlink(tree.file("outside.fab"), tree.file("sample/other.fab"));
      yield* Effect.flip(build);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "P8 V3 each native entry uses its own installed package on each pack read",
  { name: word },
  ({ name }) =>
    Effect.gen(function* () {
      const tree = yield* checkout(name);
      const build = buildPack(pathToFileURL(tree.file("sample")), "es2022");
      const point = (folder: string, target: string) =>
        tree.write(
          `sample/${folder}/node_modules/pkg/package.json`,
          packageJson("pkg", "1.0.0", { exports: "./" + target }),
        );
      for (const folder of ["left", "right"]) {
        const base = `sample/${folder}`;
        yield* tree.write(
          `${base}/${name}.fab.ts`,
          'export { declaration, implementation } from "pkg";',
        );
        const pkg = base + "/node_modules/pkg";
        yield* tree.write(
          pkg + "/values.js",
          "export const declaration = {}; export const implementation = {};",
        );
        for (const target of ["first.js", "second.js"]) {
          yield* tree.write(pkg + "/" + target, 'export * from "./values.js";');
        }
        yield* point(folder, "first.js");
      }
      // Both entries compile before the host checks the malformed declaration.
      expect((yield* Effect.flip(build))._tag).toBe("PackRefused");
      yield* point("right", "second.js");
      // Changed bytes or resolution need a fresh host, even for a repeated Effect.
      expect(yield* Effect.flip(build)).toMatchObject({ _tag: "BuildError", reason: "input" });
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect(
  "V3 scenario: a host that loaded a pack compiled elsewhere refuses one with other bytes at the same path",
  () =>
    Effect.gen(function* () {
      // Plant: drop `reserve` from `loadPack`.
      const tree = yield* checkout("elsewhere");
      yield* tree.write(
        "sample/elsewhere.fab.ts",
        "export const declaration = {}; export const implementation = {};",
      );
      const pack = yield* compilePack(pathToFileURL(tree.file("sample")), "es2022");
      // The host reads the program, and only then refuses its malformed declaration.
      expect((yield* Effect.flip(loadPack(pack)))._tag).toBe("PackRefused");
      const other = {
        ...pack,
        files: pack.files.map((file) =>
          "inputs" in file
            ? { ...file, inputs: new Map([...file.inputs.keys()].map((url) => [url, "other"])) }
            : file,
        ),
      };
      expect(yield* Effect.flip(loadPack(other))).toMatchObject({
        _tag: "BuildError",
        reason: "input",
      });
    }).pipe(Effect.provide(services), Effect.scoped),
);
