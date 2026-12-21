import { createRequire } from "node:module";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { buildProgram } from "@kalfa/os/build";
import { Effect, Result } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { externalInputs, matches } from "./build-external.ts";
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
      yield* fs.makeDirectory(file("src/node_modules/pkg"), { recursive: true });
      expect(read()).not.toBe(linked);
      const empty = read();
      yield* write("src/node_modules/pkg/index.js", "export const b = 3;");
      expect(read()).not.toBe(empty);
      const shadow = read();
      yield* write("src/node_modules/pkg/package.json", packageJson("pkg", "1.0.0"));
      expect(read()).not.toBe(shadow);
      const nearer = read();
      yield* write("src/package.json", packageJson(name, "1.0.0"));
      expect(read()).not.toBe(nearer);
      yield* fs.remove(file("src/node_modules/pkg"), { recursive: true });
      yield* fs.makeDirectory(file("near"));
      yield* fs.symlink(file("near"), file("src/node_modules/pkg"));
      yield* write(
        "src/main.ts",
        'import { b } from "pkg"; export const declaration=b; export const implementation=()=>b;',
      );
      const build = buildProgram({ entry: file("src/main.ts"), target: "es2022" });
      const before = (yield* build).version;
      const warm = () => snapshot([file("src/main.ts"), file("two/index.js")]);
      const proof = warm();
      yield* write("near/package.json", packageJson("pkg", "1.0.0"));
      yield* write("near/index.js", "export const b = 3;");
      expect((yield* build).version).not.toBe(before);
      expect(warm()).not.toBe(proof);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect("scenario: importing the interpreter before the OS still pins the loaded source", () =>
  Effect.gen(function* () {
    const { fs, file, write } = yield* checkout("preload");
    const root = join(import.meta.dirname, "..");
    const host = (name: string) => file("kalfa", "os", name);
    yield* fs.copy(import.meta.dirname, host("src"));
    yield* fs.copyFile(join(root, "package.json"), host("package.json"));
    yield* fs.symlink(join(root, "node_modules"), host("node_modules"));
    yield* write("pnpm-workspace.yaml", "");
    yield* write("pnpm-lock.yaml", "");
    // Only the order of native imports is real here. Keep the slow compiler out of this race.
    yield* write(
      "kalfa/os/src/build-installed.ts",
      `
      import { Effect } from "effect";
      const versions = { interpreter:"1".repeat(64), runner:"2".repeat(64), startup:"3".repeat(64) };
      const entries = {"InterpreterBuild.ts": versions.interpreter, "RunnerBuild.ts": versions.runner, "StartupBuild.ts": versions.startup};
      export const derive = Effect.succeed({versions,entries,files:[import.meta.dirname+"/ScriptRunner.ts"]});
    `,
    );
    const load = createRequire(host("package.json"));
    load("./src/InterpreterBuild.ts");
    const runner = host("src/ScriptRunner.ts");
    yield* fs.writeFileString(runner, (yield* fs.readFileString(runner)) + "\n");
    const { installed }: typeof import("./Installed.ts") = load("./src/Installed.ts");
    expect(Result.isFailure(yield* Effect.result(installed))).toBe(true);
  }).pipe(Effect.provide(services), Effect.scoped),
);

it.effect.prop(
  "A packed host refuses changed external package bytes",
  { sample: number, name: word },
  ({ sample, name }) =>
    Effect.gen(function* () {
      const { file, write } = yield* checkout(name);
      const main = "node_modules/dep/index.js";
      yield* write("package.json", packageJson(name, "1.0.0", { dependencies: { dep: "1.0.0" } }));
      yield* write("node_modules/dep/package.json", packageJson("dep", "1.0.0"));
      yield* write(main, "export const x = " + sample);
      const proof = externalInputs(file(), [file(main)]);
      expect(matches(file(), proof)).toBe(true);
      yield* write(main, "export const x = " + (sample + 1));
      expect(matches(file(), proof)).toBe(false);
      yield* write(main, "export const x = " + sample);
      const entry = "dist/host/index.js";
      yield* write(entry, "");
      expect(matches(file(), proof, file(entry))).toBe(true);
      yield* write("dist/host/node_modules/dep/package.json", packageJson("dep", "1.0.0"));
      yield* write("dist/host/" + main, "export const x = " + (sample + 1));
      expect(matches(file(), proof, file(entry))).toBe(false);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect("scenario: the first binding captures startup before its public export loads", () =>
  Effect.gen(function* () {
    const { file, fs, write } = yield* checkout("late");
    yield* fs.symlink(join(import.meta.dirname, "../node_modules"), file("node_modules"));
    for (const path of ["InstalledBindings.ts", "startup.ts"])
      yield* fs.copyFile(join(import.meta.dirname, path), file(path));
    yield* write(
      "Installed.ts",
      'import {Effect} from "effect"; export const installed=Effect.succeed({startup:"first"});',
    );
    yield* write("Start.ts", "export const fail=()=>()=>0; export const StartupFailed=0;");
    yield* write("StartFile.ts", "export const prepareStartup=0;");
    yield* write("InterpreterBuild.ts", "export const implementation=0;");
    yield* write("RunnerBuild.ts", "export const implementation=0, declaration=0;");
    const startup = (name: string) =>
      write(
        "StartupBuild.ts",
        `import {Effect} from "effect";export const declaration=0,implementation=()=>Effect.succeed("${name}");`,
      );
    yield* startup("first");
    const load = createRequire(file("package.json"));
    load("./InstalledBindings.ts");
    yield* startup("later");
    const { openStartup }: { openStartup: Effect.Effect<string> } = load("./startup.ts");
    expect(yield* openStartup).toBe("first");
  }).pipe(Effect.provide(services), Effect.scoped),
);

it.effect(
  "scenario: restoring an external file cannot relabel an already loaded implementation",
  () =>
    Effect.gen(function* () {
      const { file, write } = yield* checkout("restored");
      yield* write("package.json", packageJson("host", "1", { dependencies: { dep: "1" } }));
      yield* write("node_modules/dep/package.json", packageJson("dep", "1"));
      const path = "node_modules/dep/index.js";
      yield* write(path, "export const version=1;");
      const proof = externalInputs(file(), [file(path)]);
      yield* write(path, "export const version=2;");
      const load = createRequire(file("package.json"));
      expect(load("dep").version).toBe(2);
      yield* write(path, "export const version=1;");
      expect(load("dep").version).toBe(2);
      expect(matches(file(), proof, file("index.js"), "loaded")).toBe(false);
    }).pipe(Effect.provide(services), Effect.scoped),
);

it.effect("scenario: a dependency can load its own nearer copy of Program", () =>
  Effect.gen(function* () {
    const { file, write } = yield* checkout("nested");
    yield* write(
      "package.json",
      packageJson("host", "1", { dependencies: { kernel: "1", program: "1" } }),
    );
    yield* write(
      "node_modules/kernel/package.json",
      packageJson("kernel", "1", { dependencies: { program: "1" } }),
    );
    const kernel = "node_modules/kernel/src/index.js";
    yield* write(kernel, 'export {x} from "program";');
    const program = "node_modules/program/index.js";
    yield* write("node_modules/program/package.json", packageJson("program", "1"));
    yield* write(program, "export const x=1;");
    const proof = externalInputs(file(), [file(kernel), file(program)]);
    expect(matches(file(), proof)).toBe(true);
    yield* write(
      "node_modules/kernel/src/node_modules/program/package.json",
      packageJson("program", "2"),
    );
    yield* write("node_modules/kernel/src/" + program, "export const x=2;");
    expect(matches(file(), proof)).toBe(false);
  }).pipe(Effect.provide(services), Effect.scoped),
);

it.effect(
  "scenario: restoring a directory keeps its child timestamps but changes the loaded code",
  () =>
    Effect.gen(function* () {
      const { file, write } = yield* checkout("renamed");
      yield* write("package.json", packageJson("host", "1", { dependencies: { dep: "1" } }));
      yield* write(
        "node_modules/dep/package.json",
        packageJson("dep", "1", { exports: "./src/index.js" }),
      );
      yield* write("node_modules/dep/src/index.js", "export const version=1;");
      yield* write("replacement/index.js", "export const version=2;");
      yield* write(
        "probe.cjs",
        `
      const { matches, externalInputs } = require(process.argv[2]);
      const { linkSync, renameSync } = require("node:fs");
      const assert = require("node:assert/strict");
      const path = "node_modules/dep/src";
      const proof = externalInputs(__dirname, [__dirname + "/" + path + "/index.js"]);
      const valid = () => matches(__dirname, proof, __filename, "loaded");
      assert.equal(valid(), true);
      linkSync(path + "/index.js", "another-worktree.js");
      assert.equal(valid(), true);
      renameSync(path, "original");
      renameSync("replacement", path);
      assert.equal(require("dep").version, 2);
      renameSync(path, "replacement");
      renameSync("original", path);
      assert.equal(require("dep").version, 2);
      assert.equal(valid(), false);
    `,
      );
      const child = yield* (yield* ChildProcessSpawner.ChildProcessSpawner).spawn(
        ChildProcess.make(
          process.execPath,
          [file("probe.cjs"), join(import.meta.dirname, "build-external.ts")],
          { cwd: file() },
        ),
      );
      expect(yield* child.exitCode).toBe(0);
    }).pipe(Effect.provide(services), Effect.scoped),
);
