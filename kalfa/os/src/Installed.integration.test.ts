import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { snapshot } from "./build-snapshot.ts";
import { checkout, depth, number, packageJson, services, word } from "./build.test-support.ts";

it.effect.prop(
  "Lookup and byte changes invalidate a checkout even when the selected files seem unchanged",
  { sample: number, name: word },
  ({ sample, name }) =>
    Effect.gen(function* () {
      const { file, write, fs } = yield* checkout(name);
      const files = [file("src/main.ts"), file("src/pruned.ts"), file("one/index.js")];
      const read = () => snapshot(files);
      yield* write("src/main.ts", 'import "pkg"; export * from "./pruned.ts";');
      yield* write("src/pruned.ts", "export const a = 1;");
      yield* fs.utimes(files[1]!, sample, sample);
      for (const pkg of ["one", "two"]) {
        yield* write(pkg + "/package.json", packageJson("pkg", "1.0.0"));
        yield* write(pkg + "/index.js", "export const b = 2;");
      }
      yield* fs.makeDirectory(file("node_modules"));
      const link = file("node_modules/pkg");
      yield* fs.symlink(file("one"), link);
      const original = read();
      yield* write("src/pruned.ts", "export const a = 2;");
      yield* fs.utimes(files[1]!, sample, sample);
      expect(read()).not.toBe(original);
      const edited = read();
      yield* write("one/package.json", packageJson("pkg", "1.0." + sample));
      expect(read()).not.toBe(edited);
      const beforeLink = read();
      yield* fs.remove(link);
      yield* fs.symlink(file("two"), link);
      expect(read()).not.toBe(beforeLink);
      const linked = read();
      yield* write("src/node_modules/pkg/package.json", packageJson("pkg", "1.0.0"));
      expect(read()).not.toBe(linked);
      const nearer = read();
      yield* write("src/package.json", packageJson(name, "1.0.0"));
      expect(read()).not.toBe(nearer);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);
