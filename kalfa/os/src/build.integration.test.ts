import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

import { expect, it } from "@effect/vitest";
import { BuildError, buildProgram } from "@kalfa/os/build";
import { Effect, FileSystem, Redacted, Result, Schema } from "effect";
import { build as bundle, version as compilerVersion } from "esbuild";

import {
  bindingSource,
  checkout,
  depth,
  entry,
  fixture,
  number,
  packageJson,
  services,
  word,
} from "./build.test-support.ts";

const build = (file: string, target = "es2022") => buildProgram({ entry: file, target });
const properties = { sample: number, label: word };
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

it.effect.prop(
  "V1 the same consumed inputs have the same version across checkouts and unrelated edits",
  properties,
  ({ sample, label }) =>
    Effect.gen(function* () {
      const sources = {
        ...fixture,
        "ci.ts": 'import type { Ignore } from "./types.ts";\n' + fixture["ci.ts"],
        "types.ts": "export type Ignore = string;",
        "tsconfig.json": '{"compilerOptions":{"alwaysStrict":true}}',
        "pnpm-lock.yaml": "unrelated: 1",
      };
      const files = Object.entries(sources);
      const cut = sample % files.length;
      const order = [...files.slice(cut), ...files.slice(0, cut)];
      const first = yield* checkout(label);
      const second = yield* checkout(`second-${label}`);
      for (const [tree, entries, time] of [
        [first, order, sample],
        [second, order.toReversed(), sample + 1],
      ] as const) {
        for (const [name, source] of entries) {
          yield* tree.write(name, source);
          yield* tree.fs.utimes(tree.file(name), time, time);
        }
      }

      const original = yield* build(first.file("ci.ts"));
      expect((yield* build(second.file("ci.ts"))).version).toBe(original.version);
      yield* second.write(
        "package.json",
        packageJson("programs", `2.0.${sample}`, { revision: label }),
      );
      yield* second.write("review.ts", entry(JSON.stringify(label), "null"));
      yield* second.write("unused.ts", `export const unused = ${sample};`);
      yield* second.write("types.ts", "export type Ignore = boolean;");
      yield* second.write("tsconfig.json", '{"compilerOptions":{"alwaysStrict":false}}');
      yield* second.write("pnpm-lock.yaml", `unrelated: ${label}`);
      expect((yield* build(second.file("ci.ts"))).version).toBe(original.version);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

const aliasedEntry = Effect.fnUntraced(function* (label: string, filename: string) {
  const tree = yield* checkout(label);
  const linked = yield* checkout("alias");
  const directory = yield* tree.fs.realPath(tree.file());
  yield* tree.fs.symlink(directory, linked.file("project"));
  const alias = linked.file("project", filename);
  const physical = tree.path.join(directory, filename);
  expect(alias).not.toBe(physical);
  return { tree, linked, alias, physical };
});

it.effect("V1 scenario: a directory alias gives the installed counter the same version", () =>
  Effect.gen(function* () {
    const { tree, alias, physical } = yield* aliasedEntry("neutral", "counter.ts");
    yield* tree.fs.symlink(
      tree.path.resolve(import.meta.dirname, "../node_modules"),
      tree.file("node_modules"),
    );
    const code = `import {Program,State} from "@kalfa/program";
    export const Count = Program.Schema.Int;
    const count = State.make("count",{schema:Count,defaultValue:()=>0});
    export const declaration=Program.make("counter",{args:{},inputs:{},outputs:{count:Count},events:{},startup:{actions:[]},needs:[]});
    export const implementation=Program.implement(declaration,{inputs:{},outputs:()=>Program.gen(function*(){return {count:yield* count}})});`;
    yield* tree.write("counter.ts", code);
    const builds = yield* Effect.forEach([alias, physical, alias, physical], (file) =>
      Effect.result(build(file)),
    );
    expect(builds.map(Result.isSuccess)).toEqual([true, true, true, true]);
    const versions = builds.map((result) => Result.getOrThrow(result).version);
    expect(versions[0]).toHaveLength(64);
    expect(new Set(versions).size).toBe(1);
  }).pipe(Effect.provide(services), Effect.scoped),
);

it.effect.prop(
  "V1 both paths follow equal-length edits through a directory alias and the physical path",
  properties,
  ({ sample, label }) =>
    Effect.gen(function* () {
      const { tree, linked, alias, physical } = yield* aliasedEntry(label, "ci.ts");
      yield* linked.write("node_modules/pkg/package.json", packageJson("pkg", "1.0.0"));
      yield* linked.write("node_modules/pkg/index.js", "export const value = () => 1;");
      yield* tree.fs.symlink(linked.file("node_modules"), tree.file("node_modules"));
      const first = sample % 10;
      const versions = [];
      for (const [file, digit] of [
        [physical, first],
        [alias, (first + 1) % 10],
        [physical, (first + 2) % 10],
        [alias, first],
      ] as const) {
        const source = 'import { value } from "pkg";' + entry('"ci"', `() => value() + ${digit}`);
        yield* tree.fs.writeFileString(file, source);
        const built = yield* build(physical);
        expect((yield* build(alias)).version).toBe(built.version);
        versions.push(built.version);
      }
      expect(new Set(versions).size).toBe(3);
      expect(versions[3]).toBe(versions[0]);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "V2 only the users of an edited source change version",
  properties,
  ({ sample, label }) =>
    Effect.gen(function* () {
      const tree = yield* checkout(label);
      for (const [name, source] of Object.entries(fixture)) yield* tree.write(name, source);
      yield* tree.write("lazy.ts", "export const answer = 1;");
      const decide = entry('"decide"', '() => import("./lazy.ts")');
      yield* tree.write("decide.ts", decide);
      const names = ["ci", "review", "decide"];
      const versions = Effect.forEach(names, (name) =>
        Effect.map(build(tree.file(`${name}.ts`)), ({ version }) => version),
      );
      const before = yield* versions;
      const letter = String.fromCharCode(98 + (sample % 25));
      const edits = [
        ["ci.ts", fixture["ci.ts"], '"ci"', `"${letter}i"`, ["ci"]],
        ["ci.ts", fixture["ci.ts"], "direct(), 0", `direct(), ${(sample % 9) + 1}`, ["ci"]],
        ["direct.ts", fixture["direct.ts"], "right(), 0", `right(), ${(sample % 9) + 1}`, ["ci"]],
        ["left.ts", fixture["left.ts"], "shared as left", "shared as left ", ["ci"]],
        ["shared.ts", fixture["shared.ts"], '"a"', `"${letter}"`, ["ci", "review"]],
        ["cycle.ts", fixture["cycle.ts"], "() => shared", "() => [shared]", ["ci", "review"]],
        ["lazy.ts", "export const answer = 1;", "1", "2", ["decide"]],
      ] as const;
      for (const [name, original, from, to, users] of edits) {
        yield* tree.write(name, original.replace(from, to));
        const after = yield* versions;
        expect(
          names.filter((_, index) => before[index] !== after[index]),
          name,
        ).toEqual(users);
        yield* tree.write(name, original);
      }
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "V2 exact users follow selected bindings and inlined values",
  {
    ...properties,
    mode: Schema.Literals(["named", "star", "namespace", "enum-barrel"]),
    sideEffects: Schema.Boolean,
  },
  ({ sample, label, mode, sideEffects }) =>
    Effect.gen(function* () {
      const tree = yield* checkout(label);
      yield* tree.write(
        "package.json",
        packageJson("programs", "1.0.0", sideEffects ? {} : { sideEffects: false }),
      );
      const common = "export const value = () => 1;";
      const live = 'import { value } from "./common.ts"; export { value as used };';
      const dead = 'import { value } from "./common.ts"; export { value as spare };';
      yield* tree.write("common.ts", common);
      yield* tree.write("live.ts", live);
      yield* tree.write("dead.ts", dead);
      const barrel =
        mode === "star"
          ? 'export * from "./live.ts"; export * from "./dead.ts";'
          : 'export { used } from "./live.ts"; export { spare } from "./dead.ts";';
      yield* tree.write(
        "barrel.ts",
        barrel + (mode === "enum-barrel" ? 'export { Foo } from "./enum.ts";' : ""),
      );
      const enumeration = "export const enum Foo { a = 1 }";
      yield* tree.write("enum.ts", enumeration);
      const uses = mode === "namespace" ? "* as bindings" : "{ used }";
      const value = mode === "namespace" ? "bindings.used()" : "used()";
      yield* tree.write(
        "ci.ts",
        `import ${uses} from "./barrel.ts"; import { Foo } from "./${mode === "enum-barrel" ? "barrel" : "enum"}.ts";` +
          entry("1", `() => [${value}, Foo.a]`),
      );
      yield* tree.write(
        "review.ts",
        'import { spare } from "./barrel.ts";' + entry("2", "() => spare()"),
      );
      const names = ["ci", "review"];
      const builds = Effect.forEach(names, (name) =>
        Effect.gen(function* () {
          const { version } = yield* build(tree.file(`${name}.ts`));
          const reported = yield* Effect.promise(() =>
            bundle({
              absWorkingDir: tree.file(),
              entryPoints: [`./${name}.ts`],
              bundle: true,
              write: false,
              format: "esm",
              platform: "neutral",
              target: "es2022",
              tsconfigRaw: "{}",
            }),
          );
          return { version, output: reported.outputFiles[0]?.text };
        }),
      );
      const before = yield* builds;
      const edits = [
        ["dead.ts", dead, dead + `// ${label}`, ["review"], []],
        ["live.ts", live, live + `// ${label}`, ["ci"], []],
        [
          "enum.ts",
          enumeration,
          enumeration.replace("1", String((sample % 8) + 2)),
          ["ci"],
          ["ci"],
        ],
        ["common.ts", common, common.replace("1", String((sample % 8) + 2)), names, names],
      ] as const;
      const outcomes = [];
      for (const [file, original, changed, versionUsers, outputUsers] of edits) {
        yield* tree.write(file, changed);
        const after = yield* builds;
        outcomes.push({
          file,
          versions: names.filter((_, index) => before[index]?.version !== after[index]?.version),
          output: names.filter((_, index) => before[index]?.output !== after[index]?.output),
          versionUsers,
          outputUsers,
        });
        yield* tree.write(file, original);
      }
      expect(outcomes.map(({ file, versions, output }) => ({ file, versions, output }))).toEqual(
        outcomes.map(({ file, versionUsers, outputUsers }) => ({
          file,
          versions: versionUsers,
          output: outputUsers,
        })),
      );
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect(
  "V2 scenario: shared star bindings and bare initialization retain their actual paths",
  () =>
    Effect.gen(function* () {
      const tree = yield* checkout("star");
      const value = 'export { value } from "./common.ts";';
      const init = "globalThis.initialized = 1;";
      for (const [file, source] of Object.entries({
        "ci.ts":
          'import { value } from "./barrel.ts"; import "./forward.ts";' +
          entry("1", "() => value()"),
        "review.ts": entry("2", "() => 0"),
        "common.ts": "export const value = () => 1;",
        "barrel.ts":
          'export * from "./left.ts"; export * from "./right.ts"; export * from "./pure.ts";',
        "left.ts": value,
        "right.ts": value,
        "third.ts": value,
        "pure.ts": 'export { value as unused } from "./common.ts";',
        "forward.ts": 'import "./init.ts";',
        "init.ts": init,
      }))
        yield* tree.write(file, source);
      const versions = Effect.forEach(["ci", "review"], (name) =>
        Effect.map(build(tree.file(`${name}.ts`)), ({ version }) => version),
      );
      for (const initialization of [true, false]) {
        const barrel =
          'export * from "./left.ts"; export * from "./right.ts"; export * from "./pure.ts";';
        yield* tree.write(
          "barrel.ts",
          initialization ? barrel : barrel + 'export * from "./third.ts";',
        );
        yield* tree.write(
          "package.json",
          packageJson("programs", "1.0.0", initialization ? {} : { sideEffects: false }),
        );
        const before = yield* versions;
        const results = [];
        for (const [file, original, used] of [
          ["left.ts", value, true],
          ["right.ts", value, true],
          ["third.ts", value, !initialization],
          ["forward.ts", 'import "./init.ts";', initialization],
          ["init.ts", init, initialization],
          ["pure.ts", 'export { value as unused } from "./common.ts";', false],
        ] as const) {
          yield* tree.write(file, original + "// revised");
          const after = yield* versions;
          results.push({ file, changed: before[0] !== after[0], used });
          expect(after[1]).toBe(before[1]);
          yield* tree.write(file, original);
        }
        expect(results.map(({ file, changed }) => ({ file, changed }))).toEqual(
          results.map(({ file, used }) => ({ file, changed: used })),
        );
      }
    }).pipe(Effect.provide(services), Effect.scoped),
);

it.effect("V2 scenario: an emitted star barrel keeps every route of one binding", () =>
  Effect.gen(function* () {
    const tree = yield* checkout("emitting-barrel");
    const forward = 'export { value, declaration, implementation } from "./common.ts";';
    const fromBarrel = 'import { value } from "./barrel.ts";' + entry("1", "() => value()");
    const barrels = [
      'globalThis.trace = 1; export * from "./left.ts"; export * from "./right.ts"; export * from "./third.ts";',
      'export * from "./nested.ts"; export * from "./right.ts"; export * from "./third.ts";',
    ] as const;
    for (const [file, source] of Object.entries({
      "review.ts": entry("2", "() => 0"),
      "common.ts": "export const value = () => 1;" + entry("1", "value"),
      "left.ts": forward,
      "right.ts": forward,
      "third.ts": forward,
      "nested.ts": 'globalThis.trace = 1; export * from "./left.ts";',
    }))
      yield* tree.write(file, source);
    const names = ["ci", "review"];
    const versions = Effect.forEach(names, (name) =>
      Effect.map(build(tree.file(`${name}.ts`)), ({ version }) => version),
    );
    for (const [selected, barrel] of [
      ["barrel.ts", barrels[0]],
      ["barrel.ts", barrels[1]],
      ["ci.ts", barrels[0]],
    ] as const) {
      yield* tree.write("ci.ts", fromBarrel);
      yield* tree.write(selected, barrel);
      const before = yield* versions;
      for (const file of ["left.ts", "right.ts", "third.ts"]) {
        yield* tree.write(file, forward + "// revised");
        const after = yield* versions;
        expect(
          names.filter((_, index) => before[index] !== after[index]),
          file,
        ).toEqual(["ci"]);
        yield* tree.write(file, forward);
      }
    }
  }).pipe(Effect.provide(services), Effect.scoped),
);

for (const { access, implementation, routes, spare } of [
  { access: "static property", implementation: "() => ns.v()", routes: true, spare: false },
  { access: "computed property", implementation: "key => ns[key]()", routes: true, spare: true },
  { access: "enumeration", implementation: "() => Object.keys(ns)", routes: true, spare: true },
  { access: "other binding", implementation: "() => ns.spare()", routes: false, spare: true },
]) {
  for (const direct of [false, true]) {
    const context = direct ? "with an independent path" : "without an independent path";
    it.effect(`V2 scenario: emitting barrel namespace ${access} ${context}`, () =>
      Effect.gen(function* () {
        const tree = yield* checkout("emitted-namespace");
        const forward = 'export { v } from "./common.ts";';
        const other = 'export { spare } from "./spare-origin.ts";';
        const quiet = 'export { v as quiet } from "./common.ts";';
        for (const [file, source] of Object.entries({
          "ci.ts":
            'import * as ns from "./barrel.ts";' +
            (direct
              ? 'import { v as separate } from "./common.ts"; globalThis.separate = separate;'
              : "") +
            entry("1", implementation),
          "review.ts": entry("2", "() => 0"),
          "barrel.ts":
            'globalThis.trace = 1; export * from "./left.ts"; export * from "./right.ts"; export * from "./third.ts"; export { spare } from "./spare.ts"; import "./quiet.ts";',
          "left.ts": forward,
          "right.ts": forward,
          "third.ts": forward,
          "spare.ts": other,
          "quiet.ts": quiet,
          "common.ts": "export const v = () => 1;",
          "spare-origin.ts": "export const spare = () => 2;",
        }))
          yield* tree.write(file, source);
        const names = ["ci", "review"];
        const versions = Effect.forEach(names, (name) =>
          Effect.map(build(tree.file(`${name}.ts`)), ({ version }) => version),
        );
        const before = yield* versions;
        for (const [file, original, used] of [
          ["left.ts", forward, routes],
          ["right.ts", forward, routes],
          ["third.ts", forward, routes],
          ["spare.ts", other, spare],
          ["quiet.ts", quiet, false],
        ] as const) {
          yield* tree.write(file, original + "// revised");
          const after = yield* versions;
          expect(
            names.filter((_, index) => before[index] !== after[index]),
            file,
          ).toEqual(used ? ["ci"] : []);
          yield* tree.write(file, original);
        }
      }).pipe(Effect.provide(services), Effect.scoped),
    );
  }
}

it.effect.prop(
  "V3 versions follow installed dependency bytes, identities and each importer's resolution",
  properties,
  ({ sample, label }) =>
    Effect.gen(function* () {
      const tree = yield* checkout(label);
      const leftStore = `store-${label}/left/pkg`;
      const rightStore = `store-${label}/right/pkg`;
      const library = (directory: string, version: string, target = "use.js") =>
        tree.write(
          `${directory}/package.json`,
          packageJson("pkg", version, { exports: `./${target}` }),
        );
      const install = (importer: string, location: string) =>
        tree.fs.symlink(tree.file(location), tree.file(importer, "node_modules", "pkg"));
      yield* tree.write(
        "ci.ts",
        [
          'import { get as left } from "./left/use.ts";',
          'import { get as right } from "./right/use.ts";',
          entry('"ci"', "() => [left(), right()]"),
        ].join("\n"),
      );
      for (const importer of ["left", "right"]) {
        yield* tree.write(`${importer}/use.ts`, 'export { get } from "pkg";');
        yield* tree.fs.makeDirectory(tree.file(importer, "node_modules"));
      }
      for (const directory of [leftStore, rightStore]) {
        yield* tree.write(`${directory}/use.js`, "export const get = () => 1;");
        yield* tree.write(`${directory}/other.js`, "export const get = () => 1;");
      }
      yield* library(leftStore, "1.0.0");
      yield* library(rightStore, "2.0.0");
      yield* install("left", leftStore);
      yield* install("right", rightStore);

      const version = Effect.map(build(tree.file("ci.ts")), (built) => built.version);
      const before = yield* version;
      yield* tree.write("alternate.ts", "export const get = () => 0;");
      yield* tree.write(
        "tsconfig.json",
        '{"compilerOptions":{"paths":{"pkg":["./alternate.ts"]}}}',
      );
      expect(yield* version).toBe(before);
      yield* library(leftStore, `1.0.${sample}`);
      expect(yield* version).not.toBe(before);
      yield* library(leftStore, "1.0.0");
      yield* tree.write(`${leftStore}/use.js`, "export const get = () => 2;");
      expect(yield* version).not.toBe(before);
      yield* tree.write(`${leftStore}/use.js`, "export const get = () => 1;");
      yield* library(leftStore, "1.0.0", "other.js");
      expect(yield* version).not.toBe(before);
      yield* library(leftStore, "1.0.0");

      const moved = `workspace-${sample}/pkg`;
      yield* tree.fs.makeDirectory(tree.file(`workspace-${sample}`));
      yield* tree.fs.rename(tree.file(leftStore), tree.file(moved));
      yield* tree.fs.remove(tree.file("left", "node_modules", "pkg"));
      yield* install("left", moved);
      expect(yield* version).toBe(before);
      yield* tree.fs.remove(tree.file("left", "node_modules", "pkg"));
      yield* tree.fs.remove(tree.file("right", "node_modules", "pkg"));
      yield* install("left", rightStore);
      yield* install("right", moved);
      expect(yield* version).not.toBe(before);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "V3 effective module format changes the version with top-level this",
  { label: word },
  ({ label }) =>
    Effect.gen(function* () {
      const tree = yield* checkout(label);
      const name = `t3806-${label}-seen`;
      const member = `globalThis[${JSON.stringify(name)}]`;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          Reflect.deleteProperty(globalThis, name);
        }),
      );
      yield* tree.write("ci.ts", 'import "pkg";' + entry("1", `() => ${member}`));
      yield* tree.write("node_modules/pkg/index.js", `${member} = this;`);
      const manifest = (type: "module" | "commonjs", description: string) =>
        tree.write(
          "node_modules/pkg/package.json",
          packageJson("pkg", "1.0.0", {
            type,
            description,
            exports: "./index.js",
          }),
        );
      const version = Effect.map(build(tree.file("ci.ts")), (built) => built.version);
      const observed = Effect.fnUntraced(function* () {
        const output = yield* Effect.promise(() =>
          bundle({
            entryPoints: [tree.file("ci.ts")],
            bundle: true,
            write: false,
            format: "esm",
            platform: "neutral",
          }),
        );
        const bundled = output.outputFiles[0]?.text ?? "";
        const url = `data:text/javascript,${encodeURIComponent(bundled)}`;
        const loaded = yield* Effect.promise(() => import(/* @vite-ignore */ url));
        return loaded.implementation();
      });
      yield* manifest("module", "before");
      const before = yield* version;
      expect(yield* observed()).toBeUndefined();
      yield* manifest("module", label);
      expect(yield* version).toBe(before);
      yield* manifest("commonjs", label);
      expect(yield* observed()).toEqual({});
      expect(yield* version).not.toBe(before);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "V3 the enclosing package type changes default-import interop for an ESM wrapper",
  properties,
  ({ sample, label }) =>
    Effect.gen(function* () {
      const tree = yield* checkout(label);
      yield* tree.write("ci.ts", 'import run from "pkg";' + entry("1", "run"));
      const library = "node_modules/pkg";
      yield* tree.write(
        `${library}/transpiled.cjs`,
        `Object.defineProperty(exports, "__esModule", { value: true }); exports.default = ${sample};`,
      );
      const wrapper = 'import obj from "./transpiled.cjs"; export default () => obj;';
      yield* tree.write(`${library}/wrapper.js`, wrapper);
      yield* tree.write(`${library}/wrapper.mjs`, wrapper);
      const version = Effect.map(build(tree.file("ci.ts")), (built) => built.version);
      const observed = Effect.fnUntraced(function* () {
        const output = yield* Effect.promise(() =>
          bundle({
            entryPoints: [tree.file("ci.ts")],
            bundle: true,
            write: false,
            format: "esm",
            platform: "neutral",
          }),
        );
        const url = `data:text/javascript,${encodeURIComponent(output.outputFiles[0]?.text ?? "")}`;
        const bundled = yield* Effect.promise(() => import(/* @vite-ignore */ url));
        return bundled.implementation();
      });
      const manifest = (type: "module" | "commonjs", file: string, description: string) =>
        tree.write(
          `${library}/package.json`,
          packageJson("pkg", "1.0.0", {
            type,
            description,
            exports: `./${file}`,
          }),
        );
      const results = [];
      for (const file of ["wrapper.js", "wrapper.mjs"]) {
        yield* manifest("module", file, "before");
        const before = yield* version;
        expect(yield* observed()).toEqual({ default: sample });
        yield* manifest("module", file, label);
        expect(yield* version).toBe(before);
        yield* manifest("commonjs", file, label);
        const changes = file === "wrapper.js";
        expect(yield* observed()).toEqual(changes ? sample : { default: sample });
        results.push({ file, versionChanged: (yield* version) !== before, changes });
      }
      expect(results.map(({ file, versionChanged }) => ({ file, versionChanged }))).toEqual(
        results.map(({ file, changes }) => ({ file, versionChanged: changes })),
      );
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "V4 the full version hashes the fixed tuple and changes with the target",
  { target: Schema.Literals(["es2020", "es2021", "es2023", "es2024", "esnext"]), label: word },
  ({ target, label }) =>
    Effect.gen(function* () {
      const tree = yield* checkout(label);
      const source = entry("1", "2");
      yield* tree.write("ci.ts", source);
      const expected = sha256(
        JSON.stringify([
          "kalfa/os/program-version/1",
          ["esbuild", compilerVersion],
          ["neutral", "esm", true, true, "es2022", "{}", ["module", "main"], []],
          [[["own", "ci.ts"], "esm", true, sha256(source), []]],
        ]),
      );
      expect((yield* build(tree.file("ci.ts"))).version).toBe(expected);
      expect((yield* build(tree.file("ci.ts"), target)).version).not.toBe(expected);
      yield* tree.write(
        "package.json",
        packageJson("programs", "2.0.0", { description: label, revision: label }),
      );
      expect((yield* build(tree.file("ci.ts"))).version).toBe(expected);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect("V5 scenario: the generated module exposes the same pair without starting it", () =>
  Effect.gen(function* () {
    const tree = yield* checkout("binding");
    yield* tree.fs.symlink(
      tree.path.resolve(import.meta.dirname, "../node_modules"),
      tree.file("node_modules"),
    );
    const filename = 'ci "quoted".ts';
    yield* tree.write(filename, bindingSource);
    yield* tree.write(encodeURIComponent(filename), bindingSource.replace('"ci"', '"different"'));
    const built = yield* build(tree.file(filename));
    yield* tree.write("generated.mjs", built.source);
    const load = createRequire(import.meta.url);
    const original = load(tree.file(filename));
    const generated = load(tree.file("generated.mjs"));

    expect(Object.keys(generated).sort()).toEqual(["declaration", "implementation", "version"]);
    expect(generated.version).toBe(built.version);
    expect(generated.declaration).toBe(original.declaration);
    expect(generated.implementation).toBe(original.implementation);
    expect(original.Program.inspect(generated.declaration)).toMatchObject({
      success: { name: "ci" },
    });
    const pair = { declaration: generated.declaration, implementation: generated.implementation };
    expect(original.Program.bind(pair)).toMatchObject({ _tag: "Success" });
    expect(original.Program.bind({ ...pair, implementation: original.other })).toMatchObject({
      _tag: "Failure",
    });
    expect(original.calls).toBe(0);

    yield* tree.write("generated-host.mjs", built.hostSource);
    const output = yield* Effect.promise(() =>
      bundle({
        absWorkingDir: tree.file(),
        stdin: {
          resolveDir: tree.file(),
          contents: `
          import { Program } from "@kalfa/program";
          import * as original from ${JSON.stringify(`./${filename}`)};
          import { declaration, implementation, version } from "./generated-host.mjs";
          export const evidence = {
            declaration: declaration === original.declaration,
            implementation: implementation === original.implementation,
            name: Program.inspect(declaration).success?.name,
            bound: Program.bind({ declaration, implementation })._tag,
            mismatched: Program.bind({ declaration, implementation: original.other })._tag,
            calls: original.calls,
            version,
          };
        `,
        },
        bundle: true,
        write: false,
        format: "esm",
        platform: "neutral",
        treeShaking: true,
        target: "es2022",
        tsconfigRaw: "{}",
        mainFields: ["module", "main"],
        conditions: [],
      }),
    );
    yield* tree.write("bundled-host.mjs", output.outputFiles[0]?.text ?? "");
    expect(load(tree.file("bundled-host.mjs")).evidence).toEqual({
      declaration: true,
      implementation: true,
      name: "ci",
      bound: "Success",
      mismatched: "Failure",
      calls: 0,
      version: built.version,
    });
  }).pipe(Effect.provide(services), Effect.scoped),
);

it.effect.prop(
  "V5 the generated module imports entries with URL punctuation in their filenames",
  { label: word, sample: number },
  ({ label, sample }) =>
    Effect.gen(function* () {
      const tree = yield* checkout(label);
      const load = createRequire(import.meta.url);
      for (const [index, punctuation] of ["#", "?", "%"].entries()) {
        const filename = `ci${punctuation}${sample}.ts`;
        const generated = `generated-${index}.mjs`;
        yield* tree.write(filename, entry(`{ name: "${label}" }`, "() => 1"));
        const built = yield* build(tree.file(filename));
        yield* tree.write(generated, built.source);
        const selected = load(tree.file(filename));
        const loaded = load(tree.file(generated));
        expect(loaded.version).toBe(built.version);
        expect(loaded.declaration).toBe(selected.declaration);
        expect(loaded.implementation).toBe(selected.implementation);
      }
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "V5 Node and the host bundle select the actual entry despite filename collisions",
  { sample: number, label: word },
  ({ sample, label }) =>
    Effect.gen(function* () {
      const tree = yield* checkout(label);
      const load = createRequire(import.meta.url);
      for (const [index, punctuation] of [" ", "#", "?", "%"].entries()) {
        const filename = `ci${punctuation}${sample}.ts`;
        const encoded = encodeURIComponent(filename);
        yield* tree.write(filename, entry(`{ name: "${label}" }`, `() => ${sample}`));
        yield* tree.write(encoded, entry('{ name: "different" }', "() => -1"));
        for (const [caseIndex, selectedFile] of [filename, encoded].entries()) {
          const built = yield* build(tree.file(selectedFile));
          const generated = `native-${index}-${caseIndex}.mjs`;
          yield* tree.write(generated, built.source);
          const selected = load(tree.file(selectedFile));
          const native = load(tree.file(generated));
          expect(native.declaration).toBe(selected.declaration);
          expect(native.implementation).toBe(selected.implementation);
          expect(native.version).toBe(built.version);
          const output = yield* Effect.promise(() =>
            bundle({
              absWorkingDir: tree.file(),
              stdin: { contents: built.hostSource, resolveDir: tree.file() },
              bundle: true,
              write: false,
              format: "esm",
              platform: "neutral",
            }),
          );
          const bundled = `bundle-${index}-${caseIndex}.mjs`;
          yield* tree.write(bundled, output.outputFiles[0]?.text ?? "");
          const hosted = load(tree.file(bundled));
          expect(hosted.version).toBe(built.version);
          expect(hosted.declaration).toEqual(selected.declaration);
          expect(hosted.implementation()).toBe(selected.implementation());
        }
      }
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "V6 compiler helpers and discarded dynamic imports keep a build complete",
  properties,
  ({ label, sample }) =>
    Effect.gen(function* () {
      const tree = yield* checkout(label);
      yield* tree.write("ci.ts", 'import { helper } from "./helper.ts";' + entry("1", "helper"));
      const cases = [
        [
          "using",
          `export const helper = () => { using value = { [Symbol.dispose]() {} }; return ${sample}; };`,
        ],
        [
          "computed",
          `export const helper = () => ${sample}; export const spare = (name: string) => import(name);`,
        ],
        [
          "external",
          `export const helper = () => ${sample}; export const spare = () => import("${label}").catch(() => 1);`,
        ],
        [
          "indirect",
          `export const helper = () => ${sample}; export const spare = () => { const load = require; return load("${label}"); };`,
        ],
      ] as const;
      const accepted = [];
      for (const [name, source] of cases) {
        yield* tree.write("helper.ts", source);
        const result = yield* Effect.result(build(tree.file("ci.ts")));
        if (Result.isSuccess(result)) accepted.push(name);
      }
      expect(accepted).toEqual(cases.map(([name]) => name));
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "V6 incomplete builds fail with a private typed cause and no generated module",
  properties,
  ({ sample, label }) =>
    Effect.gen(function* () {
      const tree = yield* checkout(label);
      const privateMarker = `PRIVATE_MARKER_${label}`;
      const filename = `${privateMarker}.ts`;
      const source = 'import { helper } from "./helper.ts";\n' + entry("1", "helper");
      const helper = `export const helper = () => ${sample};`;
      yield* tree.write(filename, source);
      yield* tree.write("helper.ts", helper);
      const selected = tree.file(filename);
      expect((yield* build(selected)).version).toHaveLength(64);
      const refused = Effect.fnUntraced(function* (
        caseName: string,
        reason: BuildError["reason"],
        operation: ReturnType<typeof build> = build(selected),
      ) {
        const outcome = yield* Effect.result(operation);
        expect(Result.isFailure(outcome), caseName).toBe(true);
        if (!Result.isFailure(outcome)) return;
        const error = outcome.failure;
        expect(error.reason).toBe(reason);
        expect(error.cause).toBeDefined();
        const cause = error.cause === undefined ? undefined : Redacted.value(error.cause);
        expect(cause).toBeDefined();
        expect(
          JSON.stringify(Schema.encodeSync(Schema.toCodecJson(BuildError))(error)),
        ).not.toContain(privateMarker);
        expect(String(error)).not.toContain(privateMarker);
        return cause;
      });

      yield* refused("missing parent", "build", build(tree.file(privateMarker, filename)));
      for (const name of ["declaration", "implementation"]) {
        yield* tree.write(filename, source.replace(`export const ${name}`, "export const missing"));
        expect(String(yield* refused(`missing ${name}`, "build"))).toContain(privateMarker);
      }
      yield* tree.write(filename, source.replaceAll("export const", "const"));
      yield* refused("missing both exports", "build");
      yield* tree.write(filename, source);
      yield* tree.write("helper.ts", `export { helper } from "./${privateMarker}-missing.ts";`);
      yield* refused("unresolved nested import", "build");
      yield* tree.write(
        "helper.ts",
        `export const helper = (name: string) => import(name + ${JSON.stringify(label)});`,
      );
      yield* refused("computed import", "build");
      yield* tree.write(
        "helper.ts",
        "export const helper = (name: string) => { const load = require; return load(name); };",
      );
      yield* refused("indirect require", "build");
      yield* tree.write(
        "helper.ts",
        'export const helper = () => import("outside").catch(() => 1);',
      );
      yield* refused("external import", "build");

      yield* tree.write("helper.ts", 'export { helper } from "pkg";');
      yield* tree.write("node_modules/pkg/index.js", helper);
      yield* tree.write(
        "node_modules/pkg/package.json",
        JSON.stringify({
          name: "pkg",
          version: [sample, undefined, ""][sample % 3],
          exports: "./index.js",
        }),
      );
      yield* refused("invalid dependency identity", "input");

      yield* tree.write("helper.ts", helper);
      expect((yield* build(selected)).version).toHaveLength(64);
      const helperFile = tree.file("helper.ts");
      const physicalHelper = yield* tree.fs.realPath(helperFile);
      const denied = Effect.flip(tree.fs.readFile(tree.file(privateMarker)));
      const readFailure = yield* denied;
      const fs = FileSystem.FileSystem.of({
        ...tree.fs,
        readFile: (file) =>
          file === helperFile || file === physicalHelper
            ? Effect.fail(readFailure)
            : tree.fs.readFile(file),
      });
      const cause = yield* refused(
        "source read",
        "input",
        build(selected).pipe(Effect.provideService(FileSystem.FileSystem, fs)),
      );
      expect(cause).toBe(readFailure);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

for (const changed of ["ci.fab.ts", "helper.ts"]) {
  it.effect(`P8 scenario: the same host refuses a cached pair after editing ${changed}`, () =>
    Effect.gen(function* () {
      const tree = yield* checkout("rebuild");
      yield* tree.fs.symlink(
        tree.path.resolve(import.meta.dirname, "../node_modules"),
        tree.file("node_modules"),
      );
      const files = new Map([
        [
          "ci.fab.ts",
          'import { increment } from "./helper.ts";\n' +
            bindingSource.replace("calls++", "calls += increment"),
        ],
        ["helper.ts", "export const increment = 1;"],
      ]);
      for (const [name, text] of files) yield* tree.write("sample/" + name, text);
      // Use a single Node module graph so Program sees its own declaration and implementation.
      const { buildPack }: typeof import("@kalfa/os/build") = createRequire(import.meta.url)(
        "@kalfa/os/build",
      );
      const build = buildPack(pathToFileURL(tree.file("sample")), "es2022");
      const first = yield* build;
      expect((yield* build).changes).toEqual(first.changes);
      const text = files.get(changed)!;
      yield* tree.write(
        "sample/" + changed,
        text.replace("= 0;", "= 100;").replace("= 1;", "= 2;"),
      );
      expect((yield* Effect.flip(build)).reason).toBe("input");
    }).pipe(Effect.provide(services), Effect.scoped),
  );
}
