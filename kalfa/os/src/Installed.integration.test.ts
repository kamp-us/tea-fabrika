import { createRequire } from "node:module";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { buildProgram } from "@kalfa/os/build";
import { Effect, Redacted, Result } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { compile } from "./build-compiler.ts";
import { externalInputs, installedPackage, matches } from "./build-external.ts";
import { loadModule, copyPackage } from "./build-output.ts";
import { snapshot, capture } from "./build-snapshot.ts";
import { checkout, depth, number, packageJson, services, word } from "./build.test-support.ts";

it.effect.prop(
  "Lookup and byte changes invalidate a checkout even when the selected files seem unchanged",
  { sample: number, name: word },
  ({ sample, name }) =>
    Effect.gen(function* () {
      const { file, write, fs } = yield* checkout(name);
      const source = file("kalfa/os/src");
      yield* write("kalfa/os/src/build.ts", "");
      yield* write("kalfa/os/node_modules/esbuild/package.json", "{}");
      yield* write("kalfa/os/node_modules/esbuild/lib/main.js", "");
      yield* write("pnpm-lock.yaml", "");
      yield* write("pnpm-workspace.yaml", "");
      const files = [file("src/main.ts"), file("src/pruned.ts"), file("one/index.js")];
      const read = Effect.gen(function* () {
        const proof = yield* snapshot(files, undefined, source);
        expect(yield* capture(files, source)).toBe(proof);
        return proof;
      });
      yield* write("src/main.ts", 'import "pkg"; export * from "./pruned.ts";');
      yield* write("src/pruned.ts", "export const a = 1" + sample + ";");
      yield* fs.utimes(files[1]!, sample, sample);
      for (const pkg of ["one", "two"]) {
        yield* write(pkg + "/package.json", packageJson("pkg", "1.0.0"));
        yield* write(pkg + "/index.js", "export const b = 2;");
      }
      yield* fs.makeDirectory(file("node_modules"));
      const link = file("node_modules/pkg");
      yield* fs.symlink(file("one"), link);
      const original = yield* read;
      yield* write("src/pruned.ts", "export const a = 2" + sample + ";");
      yield* fs.utimes(files[1]!, sample, sample);
      expect(yield* read).not.toBe(original);
      const tool = yield* read;
      yield* write("kalfa/os/src/build.ts", name);
      expect(yield* read).not.toBe(tool);
      const edited = yield* read;
      yield* write("one/package.json", packageJson("pkg", "1.0." + sample));
      expect(yield* read).not.toBe(edited);
      const beforeLink = yield* read;
      yield* fs.remove(link);
      yield* fs.symlink(file("two"), link);
      expect(yield* read).not.toBe(beforeLink);
      const linked = yield* read;
      yield* fs.makeDirectory(file("src/node_modules/pkg"), { recursive: true });
      expect(yield* read).not.toBe(linked);
      const empty = yield* read;
      yield* write("src/node_modules/pkg/index.js", "export const b = 3;");
      expect(yield* read).not.toBe(empty);
      const shadow = yield* read;
      yield* write("src/node_modules/pkg/package.json", packageJson("pkg", "1.0.0"));
      expect(yield* read).not.toBe(shadow);
      const nearer = yield* read;
      yield* write("src/package.json", packageJson(name, "1.0.0"));
      expect(yield* read).not.toBe(nearer);
      yield* fs.makeDirectory(file("src/node_modules/@scope/" + name), { recursive: true });
      const scoped = yield* read;
      yield* write("src/node_modules/@scope/" + name + "/index.js", "export {}");
      expect(yield* read).not.toBe(scoped);
      yield* fs.remove(file("src/node_modules/pkg"), { recursive: true });
      yield* fs.makeDirectory(file("near"));
      yield* fs.symlink(file("near"), file("src/node_modules/pkg"));
      yield* write(
        "src/main.ts",
        'import { b } from "pkg"; export const declaration=b; export const implementation=()=>b;',
      );
      const build = buildProgram({ entry: file("src/main.ts"), target: "es2022" });
      const before = (yield* build).version;
      const warm = snapshot([file("src/main.ts"), file("two/index.js")], undefined, source);
      const proof = yield* warm;
      yield* write("near/package.json", packageJson("pkg", "1.0.0"));
      yield* write("near/index.js", "export const b = 3;");
      expect((yield* build).version).not.toBe(before);
      expect(yield* warm).not.toBe(proof);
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
      const proof = yield* externalInputs(file(), [file(main)]);
      expect(yield* matches(file(), proof)).toBe(true);
      yield* write(main, "export const x = " + (sample + 1));
      expect(yield* matches(file(), proof)).toBe(false);
      yield* write(main, "export const x = " + sample);
      yield* write("node_modules/dep/package.json", packageJson("dep", "2"));
      expect(yield* matches(file(), proof)).toBe(false);
      yield* write("node_modules/dep/package.json", packageJson("dep", "1.0.0"));
      const entry = "dist/host/index.js";
      yield* write(entry, "");
      expect(yield* matches(file(), proof, file(entry))).toBe(true);
      yield* write("dist/host/node_modules/dep/package.json", packageJson("dep", "1.0.0"));
      yield* write("dist/host/" + main, "export const x = " + (sample + 1));
      expect(yield* matches(file(), proof, file(entry))).toBe(false);
      const installed = installedPackage(file(entry), proof, { version: sample });
      expect((yield* Effect.flip(installed)).reason).toBe("input");
      const duplicate = externalInputs(file(), [file(main), file("dist/host/" + main)]);
      expect((yield* Effect.flip(duplicate)).reason).toBe("input");
      yield* write("package.json", packageJson(name, "1", { dependencies: { [name]: "1" } }));
      const missing = matches(file(), { [name]: proof.dep! });
      expect((yield* Effect.flip(missing)).reason).toBe("input");
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

const depManifest = "node_modules/dep/package.json";
const depEntry = "node_modules/dep/index.js";
const depHelper = "node_modules/dep/src/helper.js";
const packedEntry = "dist/host/index.js";
const installedPaths = { sample: number, name: word };

const linkedCheckout = Effect.fnUntraced(function* (sample: number, name: string) {
  const { file, fs, write } = yield* checkout(name);
  const tree = yield* fs.realPath(file());
  const root = join(tree, "host");
  const alias = join(tree, "alias");
  const put = (file: string, data: string) => write("host/" + file, data);
  const bytes = "export const x = " + sample;
  const manifest = packageJson("dep", "1.0.0");
  yield* put("package.json", packageJson(name, "1.0.0", { dependencies: { dep: "1.0.0" } }));
  yield* put(packedEntry, 'import "dep";');
  yield* put(depManifest, manifest);
  yield* put(depEntry, bytes);
  yield* put(depHelper, "export default " + sample);
  yield* fs.symlink(root, alias);
  return { root, alias, fs, put, bytes, manifest };
});

it.effect.prop(
  "Installed dependencies have one portable proof through either spelling",
  installedPaths,
  ({ sample, name }) =>
    Effect.gen(function* () {
      const { root, alias } = yield* linkedCheckout(sample, name);
      const files = [packedEntry, depHelper, depEntry];
      const original = yield* externalInputs(
        root,
        files.map((file) => join(root, file)),
      );
      for (const [host, source, main, helper] of [
        [root, root, root, root],
        [alias, alias, alias, alias],
        [root, alias, root, alias],
        [alias, root, alias, root],
      ] as const) {
        const inputs = [join(source, packedEntry), join(helper, depHelper), join(main, depEntry)];
        inputs.push(join(main === root ? alias : root, depEntry));
        const proof = yield* externalInputs(host, inputs);
        expect(Object.keys(proof)).toEqual(["dep"]);
        expect(proof.dep?.files).toEqual(["src/helper.js", "index.js"]);
        expect(proof).toEqual(original);
        for (const importer of [root, alias])
          expect(yield* matches(importer, proof, join(importer, packedEntry))).toBe(true);
      }
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "A proof made through a link rejects changed dependencies",
  installedPaths,
  ({ sample, name }) =>
    Effect.gen(function* () {
      const { alias, put, bytes, manifest } = yield* linkedCheckout(sample, name);
      const proof = yield* externalInputs(alias, [join(alias, depEntry), join(alias, depHelper)]);
      const entry = join(alias, packedEntry);
      const compare = matches(alias, proof, entry);
      expect(yield* compare).toBe(true);
      yield* put(depEntry, bytes + "+ 1");
      expect(yield* compare).toBe(false);
      yield* put(depEntry, bytes);
      yield* put(depManifest, packageJson("dep", "2.0.0"));
      expect(yield* compare).toBe(false);
      yield* put(depManifest, manifest);
      yield* put("dist/host/" + depManifest, manifest);
      yield* put("dist/host/" + depEntry, bytes);
      yield* put("dist/host/" + depHelper, "export default " + (sample + 1));
      expect(yield* compare).toBe(false);
      const installed = installedPackage(entry, proof, { version: sample });
      expect(yield* Effect.flip(installed)).toMatchObject({ _tag: "BuildError", reason: "input" });
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "Two physical dependency copies stay distinct even when their bytes agree",
  installedPaths,
  ({ sample, name }) =>
    Effect.gen(function* () {
      const { root, alias, put, bytes, manifest } = yield* linkedCheckout(sample, name);
      const entry = join(alias, depEntry);
      const original = yield* externalInputs(root, [join(root, depEntry)]);
      expect(yield* externalInputs(alias, [entry])).toEqual(original);
      yield* put("dist/host/" + depManifest, manifest);
      yield* put("dist/host/" + depEntry, bytes);
      const duplicate = externalInputs(alias, [entry, join(root, "dist/host", depEntry)]);
      expect(yield* Effect.flip(duplicate)).toMatchObject({ _tag: "BuildError", reason: "input" });
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "Missing installed proof inputs retain their typed filesystem cause",
  installedPaths,
  ({ sample, name }) =>
    Effect.gen(function* () {
      const { root, alias, fs } = yield* linkedCheckout(sample, name);
      const file = join(alias, depEntry);
      const proof = yield* externalInputs(root, [join(root, depEntry)]);
      yield* fs.remove(file);
      for (const error of [
        yield* Effect.flip(externalInputs(alias, [file])),
        yield* Effect.flip(externalInputs(join(alias, name), [])),
        yield* Effect.flip(matches(alias, proof, join(alias, packedEntry))),
      ]) {
        expect(error).toMatchObject({ _tag: "BuildError", reason: "input" });
        expect(error.cause && Redacted.value(error.cause)).toMatchObject({
          _tag: "PlatformError",
          reason: { _tag: "NotFound" },
        });
      }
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
    yield* write(
      "Start.ts",
      "export const fail=()=>()=>0; export const Change=0, ChangeResult=0, StartupFailed=0;",
    );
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
      const proof = yield* externalInputs(file(), [file(path)]);
      yield* write(path, "export const version=2;");
      const load = createRequire(file("package.json"));
      expect(load("dep").version).toBe(2);
      yield* write(path, "export const version=1;");
      expect(load("dep").version).toBe(2);
      expect(yield* matches(file(), proof, file("index.js"), "loaded")).toBe(false);
      const entry = file("dist/host/index.js");
      expect(yield* matches(file(), proof, entry)).toBe(true);
      expect((yield* Effect.flip(installedPackage(entry, proof, { version: 1 }))).reason).toBe(
        "input",
      );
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
    const proof = yield* externalInputs(file(), [file(kernel), file(program)]);
    expect(yield* matches(file(), proof)).toBe(true);
    yield* write(
      "node_modules/kernel/src/node_modules/program/package.json",
      packageJson("program", "2"),
    );
    yield* write("node_modules/kernel/src/" + program, "export const x=2;");
    expect(yield* matches(file(), proof)).toBe(false);
  }).pipe(Effect.provide(services), Effect.scoped),
);

it.effect(
  "scenario: restoring a directory keeps its child timestamps but changes the loaded code",
  () =>
    Effect.gen(function* () {
      const { file, write, fs } = yield* checkout("renamed");
      yield* write("package.json", packageJson("host", "1", { dependencies: { dep: "1" } }));
      yield* write(
        "node_modules/dep/package.json",
        packageJson("dep", "1", { exports: "./src/index.js" }),
      );
      yield* write("node_modules/dep/src/index.js", "export const version=1;");
      yield* write("replacement/index.js", "export const version=2;");
      yield* fs.symlink(
        join(import.meta.dirname, "../node_modules/effect"),
        file("node_modules/effect"),
      );
      yield* write(
        "probe.cjs",
        `
      const { matches, externalInputs } = require(process.argv[2]);
      const { linkSync, renameSync } = require("node:fs");
      const assert = require("node:assert/strict");
      const path = "node_modules/dep/src";
      const { Effect } = require("effect");
      const { services } = require(process.argv[3]);
      Effect.runPromise(Effect.gen(function* () {
      const proof = yield* externalInputs(__dirname, [__dirname + "/" + path + "/index.js"]);
      const valid = () => matches(__dirname, proof, __filename, "loaded");
      assert.equal(yield* valid(), true);
      linkSync(path + "/index.js", "another-worktree.js");
      assert.equal(yield* valid(), true);
      renameSync(path, "original");
      renameSync("replacement", path);
      assert.equal(require("dep").version, 2);
      renameSync(path, "replacement");
      renameSync("original", path);
      assert.equal(require("dep").version, 2);
      assert.equal(yield* valid(), false);
      }).pipe(Effect.provide(services)));
    `,
      );
      const child = yield* (yield* ChildProcessSpawner.ChildProcessSpawner).spawn(
        ChildProcess.make(
          process.execPath,
          [
            file("probe.cjs"),
            join(import.meta.dirname, "build-external.ts"),
            join(import.meta.dirname, "build-proof.ts"),
          ],
          { cwd: file(), stderr: "inherit" },
        ),
      );
      expect(yield* child.exitCode).toBe(0);
    }).pipe(Effect.provide(services), Effect.scoped),
);

it.effect(
  "scenario: require publishes a complete record and pins a warm checkout without the compiler",
  () =>
    Effect.gen(function* () {
      const { fs, file, write } = yield* checkout("native");
      const host = (name: string) => file("kalfa/os", name);
      yield* fs.copy(import.meta.dirname, host("src"));
      yield* fs.symlink(join(import.meta.dirname, "../node_modules"), host("node_modules"));
      yield* write("kalfa/os/package.json", packageJson("host", "1"));
      yield* write("pnpm-workspace.yaml", "");
      yield* write("pnpm-lock.yaml", "");
      yield* write(
        "kalfa/os/src/build-installed.ts",
        `
      import {Effect} from "effect";
      if (!process.argv[2].startsWith("cold")) throw Error("compiler loaded");
      const versions = { interpreter:"1".repeat(64), runner:"2".repeat(64), startup:"3".repeat(64) };
      const entries = {"InterpreterBuild.ts": versions.interpreter, "RunnerBuild.ts": versions.runner, "StartupBuild.ts": versions.startup};
      export const derive = Effect.succeed({versions,entries,files:[import.meta.dirname+"/ScriptRunner.ts"]});
    `,
      );
      yield* write(
        "kalfa/os/probe.cjs",
        `
      const {Effect} = require("effect");
      const {installed,inventory} = require("./src/Installed.ts");
      const assert = require("node:assert/strict");
      const fs = require("node:fs");
      const mode = process.argv[2];
      if (mode === "edit") fs.mkdirSync("src/node_modules");
      // Identical bytes must pass both proofs, leaving only file age to catch this.
      if (mode.endsWith("-age")) {
        const file = "src/ScriptRunner.ts";
        fs.writeFileSync(file, fs.readFileSync(file));
      }
      Effect.runPromise(Effect.gen(function* () {
        if (mode === "edit" || mode.endsWith("-age")) {
          assert.equal((yield* Effect.flip(installed)).reason, "input");
          assert.equal((yield* Effect.flip(inventory)).reason, "input");
        } else assert.equal((yield* installed).runner, "2".repeat(64));
      }));
    `,
      );
      for (const mode of ["cold-age", "cold", "warm", "warm-age", "edit"]) {
        const child = yield* (yield* ChildProcessSpawner.ChildProcessSpawner).spawn(
          ChildProcess.make(process.execPath, [host("probe.cjs"), mode], {
            cwd: host("."),
            stderr: "inherit",
          }),
        );
        expect(yield* child.exitCode).toBe(0);
        if (mode === "cold-age")
          expect(yield* fs.exists(host(".turbo/installed.json"))).toBe(false);
        else expect(yield* fs.readDirectory(host(".turbo"))).toEqual(["installed.json"]);
      }
    }).pipe(Effect.provide(services), Effect.scoped),
);

it.effect.prop(
  "A package reports failed compilation and imports and the mini owns every linked file",
  { name: word },
  ({ name }) =>
    Effect.gen(function* () {
      const { file, fs, write } = yield* checkout(name);
      const bad = file(name + ".js");
      yield* write(name + ".js", "export const broken = ;");
      for (const error of [
        yield* Effect.flip(
          compile({ entryPoints: [bad], metafile: true, write: false, logLevel: "silent" }),
        ),
        yield* Effect.flip(loadModule(bad)),
      ]) {
        expect(error.reason).toBe("build");
        expect(error.cause).toBeDefined();
      }
      yield* write("shared", name);
      yield* fs.makeDirectory(file("ws"));
      yield* fs.symlink(file("shared"), file("ws", name));
      yield* copyPackage(file("ws"), file("install/ws"));
      yield* fs.remove(file("shared"));
      expect(yield* fs.readFileString(file("install/ws", name))).toBe(name);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);
