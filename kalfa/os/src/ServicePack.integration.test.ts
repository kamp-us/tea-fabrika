import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";

import { expect, it } from "@effect/vitest";
import { buildProgram } from "@kalfa/os/build";
import { Effect } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { build as bundle } from "esbuild";

import { hash } from "./build-proof.ts";
import { bindings, companion, scan } from "./build-states.ts";
import { checkout, services } from "./build.test-support.ts";

for (const variant of ["current", "duplicate"])
  it.effect(
    `U6a scenario: a settled watch survives SQLite reopen after attempting the ${variant} listener`,
    () =>
      Effect.gen(function* () {
        const tree = yield* checkout("listener");
        yield* tree.fs.symlink(
          join(import.meta.dirname, "../node_modules"),
          tree.file("node_modules"),
        );
        const listener = yield* tree.fs.readFileString(
          join(import.meta.dirname, "../../../.kalfa/packs/fabrika/listener.fab.ts"),
        );
        const decoy = listener
          .replace(
            "type Args =",
            `export const OtherSchema = Schema.Int;
     const Other = State.make("listening", {schema: OtherSchema,defaultValue:()=>0});
     type Args =`,
          )
          .replace(
            /cancel: \(\{ watch \}.*?Program\.gen\(function\* \(\) \{/su,
            (body) => body + " yield* Other;",
          );
        expect(decoy).toContain("yield* Other");
        yield* tree.write("source/prior/fabrika/listener.fab.ts", listener + "\n// prior build");
        yield* tree.write("source/current/fabrika/listener.fab.ts", listener);
        yield* tree.write("source/duplicate/fabrika/listener.fab.ts", decoy);
        yield* tree.fs.symlink(tree.file("source"), tree.file("alias"));
        const child = yield* (yield* ChildProcessSpawner.ChildProcessSpawner).spawn(
          ChildProcess.make(
            process.execPath,
            [join(import.meta.dirname, "ServicePack.test-support.ts"), tree.file("alias"), variant],
            { stderr: "inherit" },
          ),
        );
        expect(yield* child.exitCode).toBe(0);
      }).pipe(Effect.provide(services), Effect.scoped),
  );

it.effect(
  "U6a scenario: a neutral host binds the same schema without a compiler or filesystem",
  () =>
    Effect.gen(function* () {
      const tree = yield* checkout("neutral");
      yield* tree.fs.symlink(
        join(import.meta.dirname, "../node_modules"),
        tree.file("node_modules"),
      );
      const code = `import {Program,State} from "@kalfa/program";
    export const Count = Program.Schema.Int;
    const count = State.make("count",{schema:Count,defaultValue:()=>0});
    export const declaration=Program.make("counter",{args:{},inputs:{},outputs:{count:Count},events:{},startup:{actions:[]},needs:[]});
    export const implementation=Program.implement(declaration,{inputs:{},outputs:()=>Program.gen(function*(){return {count:yield* count}})});`;
      yield* tree.write("counter.ts", code);
      const built = yield* buildProgram({ entry: tree.file("counter.ts"), target: "es2022" });
      yield* tree.write("host.mjs", built.hostSource);
      yield* tree.write(
        "proof.mjs",
        companion("./counter.ts", built.version, scan("counter.ts", code)!),
      );
      const output = yield* Effect.promise(() =>
        bundle({
          absWorkingDir: tree.file(),
          stdin: {
            resolveDir: tree.file(),
            contents: `
       import * as pair from "./host.mjs";
       import * as proof from "./proof.mjs";
       import { Count } from "./counter.ts";
       import { remember,transfer,lookup } from ${JSON.stringify(join(import.meta.dirname, "BuiltProof.ts"))};
       const load={},program={},name="/packs/test/counter";
       remember(load,proof,proof.states);
       transfer(load,pair,name,program);
       export const checked=lookup(program,name,pair.version)?.("count")===Count;
    `,
          },
          bundle: true,
          write: false,
          format: "esm",
          platform: "neutral",
          metafile: true,
          target: "es2022",
          tsconfigRaw: "{}",
          mainFields: ["module", "main"],
          conditions: [],
        }),
      );
      expect(
        Object.keys(output.metafile.inputs).filter((name) =>
          /oxc-parser|esbuild|node:fs|build-states/.test(name),
        ),
      ).toEqual([]);
      yield* tree.write("bundled.mjs", output.outputFiles[0]!.text);
      expect(createRequire(import.meta.url)(tree.file("bundled.mjs")).checked).toBe(true);
    }).pipe(Effect.provide(services), Effect.scoped),
);

it.effect(
  "U2b scenario: a changed entry or dependency withholds proof even with the same module path",
  () =>
    Effect.gen(function* () {
      const tree = yield* checkout("age");
      const entry = join(import.meta.dirname, "../../../.kalfa/packs/fabrika/listener.fab.ts");
      const bytes = yield* tree.fs.readFile(entry);
      const digest = yield* hash(bytes);
      const check = (file: string, expected: string, dependency?: string) => {
        const inputs = new Map([[file, expected]]);
        if (dependency) inputs.set(dependency, digest);
        return bindings(file, inputs);
      };
      expect((yield* check(entry, digest))?.get("listening")).toBe("Listening");
      expect(yield* check(entry, "different")).toBeUndefined();
      // The compiler records the physical directory, even under a linked checkout.
      yield* tree.fs.symlink(dirname(entry), tree.file("checkout"));
      const linked = tree.file("checkout", basename(entry));
      const inputs = new Map([[entry, digest]]);
      expect((yield* bindings(linked, inputs))?.get("listening")).toBe("Listening");
      expect(yield* bindings(linked, new Map([[entry, "different"]]))).toBeUndefined();
      // Only directories are interchangeable. Never borrow another filename's proof.
      const other = tree.file("other.fab.ts");
      yield* tree.fs.symlink(entry, other);
      expect(yield* bindings(other, inputs)).toBeUndefined();
      const copy = tree.file("listener.fab.ts");
      yield* tree.fs.writeFile(copy, bytes);
      expect(yield* check(copy, digest)).toBeUndefined();
      expect(yield* check(entry, digest, copy)).toBeUndefined();
    }).pipe(Effect.provide(services), Effect.scoped),
);
