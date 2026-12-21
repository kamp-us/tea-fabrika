import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { checkout, depth, services, word } from "./build.test-support.ts";

const { buildPack }: typeof import("./build.ts") = createRequire(import.meta.url)("./build.ts");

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
