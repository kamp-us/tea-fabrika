import { createHash } from "node:crypto";
import { createRequire } from "node:module";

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
          [[["own", "ci.ts"], "esm", sha256(source), []]],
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
      const denied = Effect.flip(tree.fs.readFile(tree.file(privateMarker)));
      const readFailure = yield* denied;
      const fs = FileSystem.FileSystem.of({
        ...tree.fs,
        readFile: (file) =>
          file === tree.file("helper.ts") ? Effect.fail(readFailure) : tree.fs.readFile(file),
      });
      yield* refused(
        "source read",
        "input",
        build(selected).pipe(Effect.provideService(FileSystem.FileSystem, fs)),
      );
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);
