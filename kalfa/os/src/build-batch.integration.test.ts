import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

import { expect, it } from "@effect/vitest";
import { compilePack } from "@kalfa/os/build";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Redacted, Result, Schema } from "effect";
import * as Esbuild from "esbuild";
import { afterAll, vi } from "vitest";

import { batch } from "./build-batch.ts";
import { checkout, depth, entry, fixture, packageJson, services } from "./build.test-support.ts";
import { versioned } from "./build.ts";
import type { BuildError } from "./BuildError.ts";

// The real compiler, with its calls counted for B5.
vi.mock("esbuild", { spy: true });

const target = "es2022";
type Built = Effect.Success<ReturnType<typeof versioned>>;

const message = ({ cause }: BuildError) => {
  const value = cause === undefined ? undefined : Redacted.value(cause);
  return value instanceof Error ? value.message : JSON.stringify(value);
};
/** All a caller can see of one build. `files` is a set, so its order says nothing. */
const seen = (result: Result.Result<Built, BuildError>) =>
  Result.isSuccess(result)
    ? {
        program: result.success.program,
        inputs: [...result.success.inputs],
        files: result.success.files.toSorted(),
      }
    : { reason: result.failure.reason, message: message(result.failure) };
/** `versioned` with nothing known is what `buildProgram` runs. It never goes through a batch. */
const alone = (file: string) => Effect.map(Effect.result(versioned({ entry: file, target })), seen);
const together = Effect.fnUntraced(function* (
  given: ReadonlyArray<string>,
  asked: ReadonlyArray<string> = given,
) {
  const look = yield* batch(given, target);
  return yield* Effect.forEach(asked, (file) => Effect.map(Effect.result(look(file)), seen));
});

const below = (end: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: end - 1 })));
/** A choice out of 100, so a rare form can be drawn rarely. */
const percent = below(100);
const flag = Arbitrary.schema(Schema.Boolean);
const link = Arbitrary.all({ to: percent, how: percent, name: percent, renamed: flag });
const graphs = Arbitrary.all({
  sideEffects: flag,
  modules: Arbitrary.array(
    Arbitrary.all({
      links: Arbitrary.array(link, { maxLength: 4 }),
      extra: percent,
      traces: percent,
      own: percent,
    }),
    { minLength: 4, maxLength: 11 },
  ),
  entries: Arbitrary.array(
    Arbitrary.all({
      folder: below(3),
      links: Arbitrary.array(link, { minLength: 1, maxLength: 3 }),
      extra: percent,
      other: percent,
      runs: flag,
    }),
    { minLength: 2, maxLength: 5 },
  ),
  order: Arbitrary.array(percent, { minLength: 5, maxLength: 5 }),
});
const at = <A>(items: ReadonlyArray<A>, index: number): A => items[index % items.length]!;

/** The drawn graph as files. Module `i` imports only modules before it, and each name has one origin. */
const written = ({
  sideEffects,
  modules,
  entries,
}: typeof graphs extends Arbitrary.Arbitrary<infer G> ? G : never) => {
  const files = new Map([
    ["package.json", packageJson("programs", "1.0.0", sideEffects ? {} : { sideEffects: false })],
    ["data.json", '{"value":1}'],
    ["plain.js", "globalThis.plain = 1;"],
    ["style.css", "a { color: red }"],
    ["common.cjs", "exports.common = () => 1;"],
  ]);
  const names: Array<ReadonlyArray<string>> = [];
  for (const [i, { links, extra, traces, own }] of modules.entries()) {
    const lines: Array<string> = [];
    const uses: Array<string> = [];
    const exported = new Set<string>();
    for (const [j, { to, how, name, renamed }] of (i === 0 ? [] : links).entries()) {
      const from = JSON.stringify(`./m${to % i}.ts`);
      const picked = at(names[to % i]!, name);
      const local = `i${j}`;
      if (how < 25) {
        lines.push(`export * from ${from};`);
        for (const each of names[to % i]!) exported.add(each);
      } else if (how < 45) {
        const as = renamed ? `r${i}_${j}` : picked;
        if (!lines.some((line) => line.includes(` as ${as} }`)))
          lines.push(`export { ${picked} as ${as} } from ${from};`);
        exported.add(as);
      } else if (how < 70) {
        lines.push(`import { ${picked} as ${local} } from ${from};`);
        uses.push(local);
      } else if (how < 82) {
        lines.push(`import * as ${local} from ${from};`);
        uses.push(renamed ? local : `${local}.${picked}`);
      } else if (how < 99) lines.push(`import ${from};`);
      else uses.push(`import(${from})`);
    }
    if (extra < 4) {
      lines.push(`import data from "./data.json"${extra < 2 ? ' with { type: "json" }' : ""};`);
      uses.push("data");
    } else if (extra < 9) lines.push('import * as plain from "./plain.js";');
    else if (extra < 12) lines.push('import "./plain.js";');
    else if (extra < 15) lines.push('import "./style.css";');
    else if (extra < 20) {
      lines.push('import { common } from "./common.cjs";');
      uses.push("common");
    }
    if (traces < 20) lines.push(`globalThis.trace${i} = 1;`);
    if (own < 80 || exported.size === 0) {
      lines.push(`export const v${i} = () => [${uses.join(", ")}];`);
      exported.add(`v${i}`);
    }
    names.push([...exported]);
    files.set(`m${i}.ts`, lines.join("\n"));
  }
  const programs: Array<string> = [];
  for (const [i, { folder, links, extra, other, runs }] of entries.entries()) {
    const up = at(["./", "../", "../../"], folder);
    const lines: Array<string> = [];
    const uses: Array<string> = [];
    for (const [j, { to, how, name, renamed }] of links.entries()) {
      const from = JSON.stringify(`${up}m${to % modules.length}.ts`);
      const picked = at(at(names, to), name);
      if (how < 60) lines.push(`import { ${picked} as i${j} } from ${from};`);
      else if (how < 80) lines.push(`import * as i${j} from ${from};`);
      else lines.push(`import ${from};`);
      if (how < 60) uses.push(`i${j}`);
      else if (how < 80) uses.push(renamed ? `i${j}` : `i${j}.${picked}`);
    }
    if (extra < 8) {
      lines.push(`import data from "${up}data.json"${extra < 4 ? ' with { type: "json" }' : ""};`);
      uses.push("data");
    }
    if (other < 40 && i > 0) {
      const from = JSON.stringify(up + at(programs, other));
      if (other < 20) lines.push(`import ${from};`);
      else {
        lines.push(`import { declaration as other } from ${from};`);
        uses.push("other");
      }
    }
    // A program that runs a statement of its own emits code even for one that only imports it.
    const run = runs ? uses.splice(0, 1) : [];
    if (run.length > 0) lines.push(`globalThis.program${i} = ${run[0]};`);
    lines.push(entry(String(i), `() => [${uses.join(", ")}]`));
    const file = at(["", "sub/", "sub/deep/"], folder) + `program${i}.ts`;
    programs.push(file);
    files.set(file, lines.join("\n"));
  }
  return { files, programs };
};

const tally = { built: 0, all: 0 };
afterAll(() => {
  // Two builds that fail alike agree, so a draw of mostly broken graphs would prove little.
  expect(tally.built).toBeGreaterThanOrEqual(tally.all / 2);
});
it.effect.prop(
  "B1 a batch answers for each entry what it answers alone, for any graph and any order",
  { graph: graphs },
  ({ graph }) =>
    Effect.gen(function* () {
      const tree = yield* checkout("graph");
      const { files, programs } = written(graph);
      for (const [name, source] of files) yield* tree.write(name, source);
      const asked = programs.map((name) => tree.file(name));
      const given = asked
        .map((file, index) => ({ file, rank: graph.order[index]! }))
        .toSorted((a, b) => a.rank - b.rank)
        .map(({ file }) => file);
      const expected = yield* Effect.forEach(asked, alone);
      tally.all += expected.length;
      tally.built += expected.filter((each) => "program" in each).length;
      expect(yield* together(given, asked)).toEqual(expected);
    }).pipe(Effect.provide(services), Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 40, full: 200 }) } },
);

const forward = 'export { value } from "./common.ts";';
const common = "export const value = () => 1;";
const asks = (name: string, from: string) =>
  `import { ${name} } from "FOLDER/${from}";` + entry("1", `() => ${name}`);
const other = "export const other = () => 2;";
/** A program that uses `value` in a statement of its own, and one that imports that program. */
const runsValue = (from: string) =>
  `import { value } from "${from}"; import { other } from "FOLDER/other.ts"; globalThis.ran = value;` +
  entry("1", "() => other()");
const importsFirst =
  'import { value } from "FOLDER/common.ts"; import { other } from "FOLDER/other.ts";' +
  'import "FOLDER/forward.ts"; import "FIRST";' +
  entry("2", "() => [value(), other()]");
/** Each neighbor could spoil the shared runs in a way of its own. `first` builds alone unless `refused` says so. */
const neighbors: ReadonlyArray<{
  readonly kind: string;
  readonly files: Readonly<Record<string, string>>;
  readonly first: string;
  readonly second: string;
  readonly refused?: true;
  readonly link?: true;
  /** The package's `sideEffects` where only one of its two forms can show the fault. */
  readonly sideEffects?: boolean;
}> = [
  {
    // The probe says nothing of the side effects of an entry's own file. The second gets the package's word for it.
    kind: "imports it, in a package without side effects",
    files: { "common.ts": common, "forward.ts": forward, "other.ts": other },
    first: runsValue("FOLDER/forward.ts"),
    second: importsFirst,
    sideEffects: false,
  },
  {
    kind: "keeps another one of the files they both reach",
    files: { "common.ts": common, "left.ts": forward, "right.ts": forward },
    first: 'import "FOLDER/right.ts";' + asks("value", "left.ts"),
    second: 'import "FOLDER/left.ts";' + asks("value", "right.ts"),
  },
  {
    kind: "starts the same file through one that only imports it",
    files: { "init.ts": "globalThis.started = 1;", "quiet.ts": 'import "./init.ts"; export {};' },
    first: 'import "FOLDER/quiet.ts";' + entry("1", "2"),
    second: 'import "FOLDER/quiet.ts";' + entry("2", "3"),
    sideEffects: true,
  },
  {
    kind: "has no implementation",
    files: { "common.ts": common, "forward.ts": forward },
    first: asks("value", "forward.ts"),
    second: "export const declaration = 1;",
  },
  {
    kind: "has a computed import",
    files: { "common.ts": common, "forward.ts": forward },
    first: asks("value", "forward.ts"),
    second: entry("1", "(name) => import(name)"),
  },
  {
    kind: "reaches a computed import that the first does not",
    files: {
      "common.ts": common,
      "forward.ts": forward,
      "load.ts": "export const load = (name) => import(name);",
    },
    first: asks("value", "forward.ts"),
    second: asks("load", "load.ts"),
  },
  {
    kind: "keeps a computed import that the first discards",
    files: { "common.ts": common + "export const load = (name) => import(name);" },
    first: asks("value", "common.ts"),
    second: asks("load", "common.ts"),
  },
  {
    kind: "loads a file that is not there",
    files: { "common.ts": common, "forward.ts": forward },
    first: asks("value", "forward.ts"),
    second: entry("1", '() => import("outside").catch(() => 1)'),
  },
  {
    kind: "emits a file that the first only forwards",
    files: { "common.ts": common, "forward.ts": forward + "export const extra = () => 2;" },
    first: asks("value", "forward.ts"),
    second: asks("extra", "forward.ts"),
  },
  {
    // Alone, the export table of the first gains `lazy.ts` as an entry it did not ask about, and refuses it. The second
    // does ask about that file, so a table for both would let the first through.
    kind: "leaves open a file that the first loads with import()",
    files: {
      "common.ts": common,
      "forward.ts": 'export { load } from "./load.ts";',
      "load.ts": 'export const load = () => import("./lazy.ts");',
      "lazy.ts": 'import "./common.ts";',
    },
    first: asks("load", "forward.ts"),
    second: 'import "FOLDER/lazy.ts";' + entry("1", "2"),
    refused: true,
  },
  {
    kind: "imports the same JSON file in the other form",
    files: { "data.json": '{"value":1}' },
    first: 'import data from "FOLDER/data.json";' + entry("1", "() => data"),
    second: 'import data from "FOLDER/data.json" with { type: "json" };' + entry("1", "() => data"),
  },
  {
    kind: "imports the JSON file it discards in the other form",
    files: {
      "data.json": '{"value":1}',
      "common.ts": 'import data from "./data.json"; export const spare = data;' + common,
      "forward.ts": forward,
    },
    first: asks("value", "forward.ts"),
    second: 'import data from "FOLDER/data.json" with { type: "json" };' + entry("1", "() => data"),
  },
  {
    kind: "imports a style sheet, as it does",
    files: {
      "common.ts": 'import "./style.css";' + common,
      "forward.ts": forward,
      "style.css": '@import "./colors.css"; a { color: red }',
      "colors.css": "b { color: blue }",
    },
    first: asks("value", "forward.ts"),
    second: 'import "FOLDER/colors.css";' + entry("1", "2"),
  },
  {
    kind: "reaches files by a pattern, as it does",
    files: {
      "common.ts": common + 'export const load = (name) => import("./parts/" + name + ".ts");',
      "parts/one.ts": "export const one = 1;",
    },
    first: asks("value", "common.ts"),
    second: asks("load", "common.ts"),
    refused: true,
  },
  {
    kind: "needs a join of star exports",
    files: {
      "common.ts": common,
      "forward.ts": forward,
      "left.ts": forward,
      "right.ts": forward,
      "barrel.ts": 'export * from "./left.ts"; export * from "./right.ts";',
    },
    first: asks("value", "forward.ts"),
    second: asks("value", "barrel.ts"),
  },
  {
    kind: "is reached through a link",
    files: {
      "common.ts": common,
      "forward.ts": forward,
      "hidden/real.ts":
        'export { value as declaration, value as implementation } from "../forward.ts";',
    },
    first: asks("value", "forward.ts"),
    second: "hidden/real.ts",
    link: true,
  },
];
for (const { kind, files, first, second, refused, link, sideEffects: pinned } of neighbors) {
  it.effect.prop(
    `B1 an entry has its own answer beside one that ${kind}`,
    { drawn: flag, folders: Arbitrary.all([flag, flag]) },
    ({ drawn, folders }) =>
      Effect.gen(function* () {
        const tree = yield* checkout("neighbor");
        const manifest = packageJson(
          "programs",
          "1.0.0",
          (pinned ?? drawn) ? {} : { sideEffects: false },
        );
        yield* tree.write("package.json", manifest);
        for (const [name, source] of Object.entries(files)) yield* tree.write(name, source);
        const place = (name: string, deep: boolean) => (deep ? `${name}/deep/` : "") + `${name}.ts`;
        const source = (text: string, deep: boolean) =>
          text.replaceAll("FOLDER", deep ? "../.." : ".");
        const [firstFile, secondFile] = [place("first", folders[0]), place("second", folders[1])];
        const importing = second.replaceAll("FIRST", `FOLDER/${firstFile}`);
        yield* tree.write(firstFile, source(first, folders[0]));
        if (link) {
          yield* tree.fs.makeDirectory(tree.path.dirname(tree.file(secondFile)), {
            recursive: true,
          });
          yield* tree.fs.symlink(tree.file(second), tree.file(secondFile));
        } else yield* tree.write(secondFile, source(importing, folders[1]));
        const asked = [tree.file(firstFile), tree.file(secondFile)];
        const expected = yield* Effect.forEach(asked, alone);
        expect("program" in expected[0]!).toBe(refused === undefined);
        for (const given of [asked, asked.toReversed()])
          expect(yield* together(given, asked)).toEqual(expected);
      }).pipe(Effect.provide(services), Effect.scoped),
    depth,
  );
}

it.effect("B1 scenario: an entry the batch was not given, or was given twice, is still built", () =>
  Effect.gen(function* () {
    const tree = yield* checkout("other");
    for (const [name, source] of Object.entries(fixture)) yield* tree.write(name, source);
    const [ci, review, decide, missing] = ["ci", "review", "decide", "missing/ci"].map((name) =>
      tree.file(`${name}.ts`),
    ) as [string, string, string, string];
    const asked = [ci, review, decide, missing];
    const expected = yield* Effect.forEach(asked, alone);
    for (const given of [[], [ci], [ci, review, ci], [ci, missing, review]])
      expect(yield* together(given, asked)).toEqual(expected);
  }).pipe(Effect.provide(services), Effect.scoped),
);

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
it.effect("B2 format: the versions of a batch hash the rows the format names", () =>
  Effect.gen(function* () {
    const tree = yield* checkout("format");
    const sources = {
      ...fixture,
      "decide.ts": entry('"decide"', '() => import("./lazy.ts")'),
      "lazy.ts": "export const answer = 1;",
    };
    for (const [name, source] of Object.entries(sources)) yield* tree.write(name, source);
    const expected = (
      rows: ReadonlyArray<readonly [keyof typeof sources, ...ReadonlyArray<number>]>,
      kind = "import-statement",
    ) =>
      sha256(
        JSON.stringify([
          "kalfa/os/program-version/1",
          ["esbuild", Esbuild.version],
          ["neutral", "esm", true, true, target, "{}", ["module", "main"], []],
          rows.map(([name, ...edges]) => [
            ["own", name],
            "esm",
            true,
            sha256(sources[name]),
            edges.map((to) => [kind, to]),
          ]),
        ]),
      );
    const files = ["ci.ts", "review.ts", "decide.ts"].map((name) => tree.file(name));
    const versions = [
      expected([
        ["ci.ts", 1],
        ["direct.ts", 2, 3],
        ["left.ts", 4],
        ["right.ts", 4],
        ["shared.ts", 5],
        ["cycle.ts", 4],
      ]),
      expected([
        ["review.ts", 1],
        ["shared.ts", 2],
        ["cycle.ts", 1],
      ]),
      expected([["decide.ts", 1], ["lazy.ts"]], "dynamic-import"),
    ];
    const versionsOf = (built: ReadonlyArray<ReturnType<typeof seen>>) =>
      built.map((each) => ("program" in each ? each.program.version : each));
    expect(versionsOf(yield* Effect.forEach(files, alone))).toEqual(versions);
    expect(versionsOf(yield* together(files))).toEqual(versions);
  }).pipe(Effect.provide(services), Effect.scoped),
);

it.effect.prop(
  "B3 an edit changes only the versions of its users",
  { letter: below(25), digit: below(9) },
  ({ letter, digit }) =>
    Effect.gen(function* () {
      const tree = yield* checkout("edits");
      const lazy = "export const answer = 1;";
      const sources = {
        ...fixture,
        "decide.ts": entry('"decide"', '() => import("./lazy.ts")'),
        "lazy.ts": lazy,
      };
      for (const [name, source] of Object.entries(sources)) yield* tree.write(name, source);
      const names = ["ci", "review", "decide"];
      const versions = Effect.map(together(names.map((name) => tree.file(`${name}.ts`))), (built) =>
        built.map((each) => ("program" in each ? each.program.version : undefined)),
      );
      const before = yield* versions;
      expect(before).not.toContain(undefined);
      const text = String.fromCharCode(98 + letter);
      const edits = [
        ["ci.ts", "direct(), 0", `direct(), ${digit + 1}`, ["ci"]],
        ["direct.ts", "right(), 0", `right(), ${digit + 1}`, ["ci"]],
        ["left.ts", "shared as left", "shared as left ", ["ci"]],
        ["shared.ts", '"a"', `"${text}"`, ["ci", "review"]],
        ["cycle.ts", "() => shared", "() => [shared]", ["ci", "review"]],
        ["lazy.ts", "1", String(digit + 2), ["decide"]],
        ["unused.ts", '"outside"', `"${text}"`, []],
        // Only the graph can tell that this file now runs. No file that was selected before has changed.
        ["unused.ts", "export", `globalThis.${text} = 1; export`, ["ci"]],
      ] as const;
      for (const [name, from, to, users] of edits) {
        yield* tree.write(name, sources[name].replace(from, to));
        const after = yield* versions;
        expect(after).not.toContain(undefined);
        expect(
          names.filter((_, index) => before[index] !== after[index]),
          `${name}: ${to}`,
        ).toEqual(users);
        yield* tree.write(name, sources[name]);
      }
      expect(yield* versions).toEqual(before);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect(
  "B3 scenario: a program that imports another keeps its version when only that one changes its imports",
  () =>
    Effect.gen(function* () {
      const tree = yield* checkout("importing");
      const local = (text: string) => text.replaceAll("FOLDER", ".").replaceAll("FIRST", "./a.ts");
      const sources = {
        "package.json": packageJson("programs", "1.0.0", { sideEffects: false }),
        "common.ts": common,
        "forward.ts": forward,
        "other.ts": other,
        "a.ts": local(runsValue("FOLDER/forward.ts")),
        "b.ts": local(importsFirst),
      };
      for (const [name, source] of Object.entries(sources)) yield* tree.write(name, source);
      const [a, b] = [tree.file("a.ts"), tree.file("b.ts")];
      const expected = yield* alone(b);
      expect(expected).toHaveProperty("program");
      const answers = Effect.forEach(
        [
          [a, b],
          [b, a],
        ],
        (given) => together(given, [b]),
      );
      const unmoved = [[expected], [expected]];
      expect(yield* answers).toEqual(unmoved);
      yield* tree.write("forward.ts", forward + "// revised");
      expect(yield* answers).toEqual(unmoved);
      yield* tree.write("a.ts", local(runsValue("FOLDER/common.ts")));
      expect(yield* answers).toEqual(unmoved);
    }).pipe(Effect.provide(services), Effect.scoped),
);

// The reader's order: a folder's own files by name, then the folders in it.
const walk = ["a", "z", "m/a", "m/z", "q/b"];
it.effect.prop(
  "B4 a pack gives the error of its first bad file, in walk order",
  {
    files: Arbitrary.array(Arbitrary.schema(Schema.Literals(["program", "broken", "link"])), {
      minLength: walk.length,
      maxLength: walk.length,
    }),
  },
  ({ files }) =>
    Effect.gen(function* () {
      const tree = yield* checkout("pack");
      const name = (index: number) => `pack/${walk[index]}.fab.ts`;
      yield* tree.write("linked.ts", entry("1", "2"));
      // Written backwards, so no order on disk can stand in for the walk.
      for (const [index, file] of [...files.entries()].toReversed()) {
        yield* tree.write(name(index), file === "broken" ? "export {};" : entry(`${index}`, "2"));
        if (file !== "link") continue;
        yield* tree.fs.remove(tree.file(name(index)));
        yield* tree.fs.symlink(tree.file("linked.ts"), tree.file(name(index)));
      }
      const pack = yield* Effect.result(
        compilePack(pathToFileURL(tree.file("pack") + "/"), target),
      );
      const bad = files.findIndex((file) => file !== "program");
      if (Result.isSuccess(pack)) {
        expect(bad).toBe(-1);
        expect(pack.success.files.map(({ path }) => path)).toEqual(
          walk.map((each) => `${each}.fab.ts`),
        );
        return;
      }
      const { failure } = pack;
      if (files[bad] === "link")
        expect(failure).toMatchObject({ _tag: "PackRefused", reason: "invalid" });
      else {
        expect(failure._tag).toBe("BuildError");
        if (failure._tag === "BuildError")
          expect({ reason: failure.reason, message: message(failure) }).toEqual(
            yield* alone(tree.file(name(bad))),
          );
      }
    }).pipe(Effect.provide(services), Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 12, full: 60 }) } },
);

it.effect(
  "B5 entries that agree take the same number of compiler runs, however many they are",
  () =>
    Effect.gen(function* () {
      const runs = [];
      for (const count of [2, 5, 9]) {
        const tree = yield* checkout("sharing");
        yield* tree.write("package.json", packageJson("programs", "1.0.0", { sideEffects: false }));
        yield* tree.write("common.ts", common);
        yield* tree.write("forward.ts", forward);
        const files = [];
        for (let index = 0; index < count; index++) {
          // Every entry has a folder of its own, at three depths.
          const file = `p${index}/` + "deep/".repeat(index % 3) + "program.ts";
          const up = "../".repeat((index % 3) + 1);
          yield* tree.write(
            file,
            `import { value } from "${up}forward.ts";` + entry(`${index}`, "value"),
          );
          files.push(tree.file(file));
        }
        vi.mocked(Esbuild.build).mockClear();
        const built = yield* together(files);
        runs.push(vi.mocked(Esbuild.build).mock.calls.length);
        expect(built.filter((each) => "program" in each)).toHaveLength(count);
      }
      // The files, the export table and the binding probe.
      expect(runs).toEqual([3, 3, 3]);
    }).pipe(Effect.provide(services), Effect.scoped),
);

it.effect("B5 a pack takes the same number of compiler runs, however many programs it holds", () =>
  Effect.gen(function* () {
    const runs = [];
    for (const count of [2, 5, 9]) {
      const tree = yield* checkout("pack-sharing");
      yield* tree.write("package.json", packageJson("programs", "1.0.0", { sideEffects: false }));
      yield* tree.write("common.ts", common);
      yield* tree.write("forward.ts", forward);
      for (let index = 0; index < count; index++)
        yield* tree.write(
          `pack/p${index}.fab.ts`,
          'import { value } from "../forward.ts";' + entry(`${index}`, "value"),
        );
      vi.mocked(Esbuild.build).mockClear();
      const { files } = yield* compilePack(pathToFileURL(tree.file("pack") + "/"), target);
      runs.push(vi.mocked(Esbuild.build).mock.calls.length);
      expect(files).toHaveLength(count);
    }
    expect(runs).toEqual([3, 3, 3]);
  }).pipe(Effect.provide(services), Effect.scoped),
);
