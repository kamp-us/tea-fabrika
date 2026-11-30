import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
// K1 to K7: what the package's own files say. It stands alone (decision on small libraries usable alone):
// it names no other package of this repository, it has no dependencies, and no file in it names the repository. K5 holds its
// code free of a fixed limit: every limit is a setting. K6 holds the memory run of the shared laws whole: one file per group.
// K7 holds where each group's laws are written: in the file named for the group.
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import manifest from "../package.json" with { type: "json" };
import * as HistoryTest from "./HistoryTest.ts";
import { MEMORY, memorySubject } from "./MemorySeed.test-support.ts";
import * as Rebase from "./Rebase.test-support.ts";
import * as RepositoryTest from "./RepositoryTest.ts";
import { GROUPS, part } from "./SharedLaws.test-support.ts";
import * as Squash from "./Squash.test-support.ts";

// The one package of this repository a kalfa package may name as a dev dependency, and only there: the shared test
// settings its vitest.config.ts merges (the owner's yes of 2026-11-28; decisions 0098 and 0047).
const QUALITY = ["@kal", "fa/quality"].join("");

/** The dev dependencies but the shared test settings. */
const devOnly = (deps: Readonly<Record<string, string>>) =>
  Object.fromEntries(Object.entries(deps).filter(([name]) => name !== QUALITY));

const Manifest = Schema.Struct({
  name: Schema.String,
  dependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  devDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependencies: Schema.Record(Schema.String, Schema.String),
  peerDependenciesMeta: Schema.Record(Schema.String, Schema.Struct({ optional: Schema.Boolean })),
  exports: Schema.Record(Schema.String, Schema.String),
});

// The names are written in two halves so this file does not hold them whole.
const OTHERS = [`@kal${"fa"}/`, `@kam${"pus"}/`, `@tea-fab${"rika"}/`];

const EXPORTS = [
  "./CommitId",
  "./Ref",
  "./Commit",
  "./Tree",
  "./Diff",
  "./Settings",
  "./Repository",
  "./MergeCommit",
  "./CommitEdit",
  "./Remote",
  "./Credentials",
  "./memory",
  "./process",
  "./test",
  "./test/History",
  "./package.json",
];

// Plant: add a package of the repository (the shared test package) to the dev dependencies; add the npm package `diff` to
// `dependencies`; leave `./Diff`, `./CommitEdit`, `./Remote` or `./Credentials` out of the exports; export `./internal/object`; point `./MergeCommit` at a file that is not there.
it("K1 scenario: the manifest names no workspace package, has no dependencies, exports exactly the plan's list, and each export is a file", () => {
  const parsed = Schema.decodeUnknownSync(Manifest)(manifest);

  const names = [
    ...Object.keys(devOnly(parsed.devDependencies)),
    ...Object.keys(parsed.peerDependencies),
    ...Object.keys(parsed.dependencies ?? {}),
  ];

  expect(
    names.filter((name) => OTHERS.some((other) => name.startsWith(other))),
    "no package of this repository",
  ).toEqual([]);
  expect(parsed.dependencies, "no dependencies").toBeUndefined();

  const optional = Object.entries(parsed.peerDependenciesMeta)
    .filter(([, meta]) => meta.optional)
    .map(([name]) => name);

  expect(
    Object.keys(parsed.peerDependencies).filter((name) => !optional.includes(name)),
    "effect is the one required peer",
  ).toEqual(["effect"]);
  expect([...optional].sort(), "the test tools are optional peers").toEqual(["@effect/vitest", "vitest"]);
  expect(Object.keys(parsed.exports).sort()).toEqual([...EXPORTS].sort());

  for (const [name, target] of Object.entries(parsed.exports)) {
    expect(
      existsSync(fileURLToPath(new URL(target, new URL("../", import.meta.url)))),
      `${name} is the file ${target}`,
    ).toBe(true);
  }
});

const WORDS = [`fab${"rika"}`, `kam${"pus"}`, `kamp-${"us"}`, `.kal${"fa/"}`];

// The files git lists in a package folder, tracked or new and never ignored, as names from that folder. `-z` keeps a
// name with a space or a quote whole. A file deleted but not yet committed is still listed, so a name that is gone is
// skipped. A git that fails throws, and the law that asked is red.
const listedBy = (root: string): ReadonlyArray<string> =>
  execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" })
    .split("\0")
    .filter((file) => file !== "" && existsSync(join(root, file)) && statSync(join(root, file)).isFile());

/** The package's files, as git lists them, each as a full path. */
const filesUnder = (root: URL): ReadonlyArray<string> =>
  listedBy(fileURLToPath(root)).map((file) => fileURLToPath(new URL(file, root)));

// Plant: write the repository's own name in the README; drop `--exclude-standard`, and node_modules is in the list.
// K2 stays in this plain file, not an integration one, though it starts git: the call is a quick read of the
// checkout the law reads anyway, and an integration file would take K2 off pull requests.
it("K2 scenario: no file of the package names this repository or its records, in any letter case", () => {
  const root = new URL("../", import.meta.url);
  const files = filesUnder(root);
  expect(files.length, "the package has files").toBeGreaterThan(5);
  // pnpm makes node_modules in every package folder before a test runs, and git ignores it: it is the ignored
  // folder every run has, so a list that skipped git's ignores would hold it.
  expect(files.filter((file) => relative(fileURLToPath(root), file).startsWith("node_modules/"))).toEqual([]);

  for (const file of files) {
    const text = readFileSync(file, "utf8").toLowerCase();

    for (const word of WORDS) {
      expect(text.includes(word), `${file} names ${word}`).toBe(false);
    }
  }
});

// The word for a human being, written in two halves so this file does not hold it whole.
const NOT_A_SIGNATURE = `Per${"son"}`;

// Plant: name a test type for a human being again.
it("K3 scenario: no file of the package names a signature for a human being; the glossary's word is Signature", () => {
  const files = filesUnder(new URL("../", import.meta.url));

  for (const file of files) {
    expect(readFileSync(file, "utf8").includes(NOT_A_SIGNATURE), `${file} holds the word`).toBe(false);
  }
});

// Plant: export one more helper from either entry; leave `FetchTest` out of `/test`; leak a carrier helper into `FetchTest`.
it("K4 scenario: the public test entries export only what a caller needs", () => {
  expect(Object.keys(RepositoryTest).sort(), "/test").toEqual(["FetchTest", "settings", "suite"]);
  expect(Object.keys(HistoryTest).sort(), "/test/History").toEqual(["shapes", "textureArb"]);
  expect(Object.keys(RepositoryTest.FetchTest).sort(), "/test's FetchTest").toEqual([
    "NOWHERE",
    "ORIGIN",
    "fetchCarrier",
    "holdGate",
    "readBack",
    "recorder",
    "suite",
  ]);
});

// What K5 leaves out: a test names a time on purpose, the two test layers hold test settings, and `Settings.ts` is where limits are named.
const NOT_SCANNED = /(?:\.test\.ts|\.test-support\.ts)$|^(?:RepositoryTest|HistoryTest|Settings)\.ts$/;

const UNITS = "nanos?|micros?|millis?|seconds?|minutes?|hours?|days?|weeks?";

// `Duration.seconds(5)`, with any space around the dot or before the parenthesis.
const DURATION_CALL = /Duration\s*\.\s*(?:nanos|micros|millis|seconds|minutes|hours|days|weeks)\s*\(/;

// A unit as a quoted word, with an amount or without: `"5 seconds"`, and the `"seconds"` of `[5, "seconds"]`.
const DURATION_TEXT = new RegExp(`["'\`]\\s*(?:\\d[\\d_.]*\\s*)?(?:${UNITS})\\s*["'\`]`);

// A number written out, or a sum or product of numbers: `5000`, `10_000`, `5 * 1000`.
const NUMBER = String.raw`\d[\d_.]*(?:\s*[-+*/%]\s*\(?\s*\d[\d_.]*\s*\)?)*`;

// A top-level constant of any case, annotated or not, that is only a number: `const KILL_AFTER: Duration.Input = 5000;`.
// It starts at the line's first column, so an indented `const first = 0;` inside a function is not a limit and is not read.
const COUNT_CONSTANT = new RegExp(
  String.raw`^(?:export )?const (\w+)\s*(?::[^=\n]+)?=\s*\(?\s*${NUMBER}\s*\)?\s*;`,
  "gm",
);

// A name that says it is a length of time or a wait, given a number: `forceKillAfter: 5000`, `duration: 10_000`, `timeout = 30`.
// A bare `time` is not here: `{ time: 0 }` is a commit's timestamp, a point in time and not a length. `waitTime: 5` is.
const TIME_KEY = new RegExp(
  String.raw`\b\w*(?:killafter|duration|timeout|delay|interval|wait|deadline|ttl|after|\w+time|${UNITS.replaceAll("?", "")})\s*[:=]\s*\(?\s*${NUMBER}\s*\)?\s*(?=[,;)}\n])`,
  "i",
);

// Each is git's own rule or git's own fixed format, not a limit an app could choose: how far into a file git looks for a NUL
// to call it binary, and how much of a printed row a parser reads.
const GIT_OWN = ["BINARY_WINDOW", "HEADER_BYTES", "HEAD_BYTES"];

// Plant: put `const KILL_AFTER = Duration.seconds(5);` back in `ProcessRepository.ts`; write `forceKillAfter: "5 seconds"`
// there; and each of `forceKillAfter: 5000`, `const KILL_AFTER: Duration.Input = 5000;`, `const killAfter = 5000;`,
// `const KILL_AFTER = 5 * 1000;`, `[5, "seconds"]`, `Duration.seconds (5)` and `duration: 10_000`; add `const MOST_PATHS = 1000;` to `internal/lookup.ts` and scan only the top folder, so the scanned-list check fails it;
// remove `BINARY_WINDOW` from `internal/lines.ts` and keep it allowed, so "found exactly once" fails it.
it("K5 scenario: no code of the package holds a fixed duration or a fixed number as a limit, except git's own three constants", () => {
  const root = new URL("./", import.meta.url);

  const scanned = filesUnder(root)
    .map((file) => relative(fileURLToPath(root), file))
    .filter((file) => file.endsWith(".ts") && !NOT_SCANNED.test(file));

  expect(scanned, "the scan reads the adapters and a folder below").toEqual(
    expect.arrayContaining([
      "ProcessRepository.ts",
      "MemoryRepository.ts",
      "internal/parse.ts",
      "internal/lines.ts",
      "internal/lookup.ts",
    ]),
  );

  const found: Array<string> = [];

  for (const file of scanned) {
    const text = readFileSync(new URL(file, root), "utf8");
    expect(DURATION_CALL.test(text), `${file} builds a fixed duration`).toBe(false);
    expect(DURATION_TEXT.test(text), `${file} writes a fixed duration as text`).toBe(false);
    expect(TIME_KEY.exec(text)?.[0], `${file} gives a time or wait a number`).toBeUndefined();

    for (const [, name] of text.matchAll(COUNT_CONSTANT)) {
      found.push(name ?? "");
    }
  }

  expect(found.toSorted(), "each constant that is a number is git's own, found once").toEqual(GIT_OWN.toSorted());
});

// Plant: widen `COUNT_CONSTANT` back to `^[ \t]*`: the function-local `const first = 0;` is found, red. Widen `TIME_KEY` back to a bare
// `time`: `{ time: 0 }` is found, red. Drop `after` and `killafter` from `TIME_KEY`: `forceKillAfter: 5000` is not found, red; drop `\w+time`: `waitTime: 5` is not found, red.
it("K5 vector: a number kept inside a function or as a timestamp is not a limit, and every spelling of a fixed limit stays caught", () => {
  const constants = (text: string) => [...text.matchAll(COUNT_CONSTANT)].map(([, name]) => name);

  for (const local of [
    "const f = () => {\n  const first = 0;\n  return first;\n};",
    "export const walk = () => {\n    const start = 1;\n};",
    "const g = () => {\n\tconst last = 5 * 1000;\n};",
  ]) {
    expect(constants(local), local).toEqual([]);
  }

  expect(TIME_KEY.exec("const sig = { name, email, time: 0, offset: 0 };")?.[0]).toBeUndefined();

  for (const [text, name] of [
    ["const KILL_AFTER: Duration.Input = 5000;", "KILL_AFTER"],
    ["const killAfter = 5000;", "killAfter"],
    ["const KILL_AFTER = 5 * 1000;", "KILL_AFTER"],
    ["export const MOST_PATHS = 1000;", "MOST_PATHS"],
    ["const f = () => {\n  const first = 0;\n};\nconst LIMIT = 10_000;", "LIMIT"],
  ] as const) {
    expect(constants(text), text).toEqual([name]);
  }

  for (const text of [
    "forceKillAfter: 5000,",
    "duration: 10_000,",
    "timeout = 30;",
    "{ waitTime: 5 }",
    "{ seconds: 5 }",
  ]) {
    expect(TIME_KEY.exec(text)?.[0], text).toBeDefined();
  }
});

// The memory run of the shared laws, as git lists its files: `MemoryRepository.<group>.test.ts` for each group, and the
// adapter's own laws in `MemoryRepository.test.ts`.
const PART_FILE = /^MemoryRepository\.(.+)\.test\.ts$/;

// Plant: delete `MemoryRepository.squash-checks.test.ts`; add `MemoryRepository.extra.test.ts`; add a group with no file.
it("K6 scenario: each group of the shared laws has exactly one memory file named for it, and no other memory file is there", () => {
  const root = new URL("./", import.meta.url);
  const names = filesUnder(root).map((file) => relative(fileURLToPath(root), file));
  expect(names, "the adapter's own laws stay in their file").toContain("MemoryRepository.test.ts");

  const parts = names.flatMap((name) => {
    const group = PART_FILE.exec(name)?.[1];

    return group === undefined ? [] : [group];
  });

  expect(parts.toSorted(), "one file for each group, and none for anything else").toEqual(
    Object.keys(GROUPS).toSorted(),
  );
});

// Plant: take the group from an argument the caller writes; accept an unknown name and run nothing.
it("K6 scenario: a part file's group is its name, and a name that is no group throws on load", () => {
  for (const file of ["MemoryRepository.nope.test.ts", "MemoryRepository.test.ts", "MemoryRepository.reads.ts"]) {
    expect(() => part("memory", memorySubject, MEMORY, `/any/where/${file}`), file).toThrow(
      /no group of the shared laws/,
    );
  }
});

// The files the shared laws are written in, as git lists them: `SharedLaws.<group>.test-support.ts` for each group but
// those of rebase and squash, which their own files hold.
const GROUP_FILE = /^SharedLaws\.(.+)\.test-support\.ts$/;

// Plant: define a group again in SharedLaws.test-support.ts and point `GROUPS` at it; export `reads` from the history
// file; add `SharedLaws.extra.test-support.ts`; make the reads file only re-export `reads` from another file; define
// `textInline` in the index, point `GROUPS.text` at it and re-export it from the text file.
it("K7 scenario: each group of the shared laws is written in the file named for it, and that file holds no other group", async () => {
  const root = new URL("./", import.meta.url);
  const names = filesUnder(root).map((file) => relative(fileURLToPath(root), file));
  const groups: Readonly<Record<string, unknown>> = GROUPS;
  const every = new Set(Object.values(groups));
  const files: Array<string> = [];

  for (const name of names) {
    const group = GROUP_FILE.exec(name)?.[1];

    if (group === undefined) {
      continue;
    }

    files.push(group);
    expect(Object.keys(groups), `${name} is named for a group`).toContain(group);

    const module: Readonly<Record<string, unknown>> = await import(join(fileURLToPath(root), name));
    const exported = Object.entries(module).filter(([, value]) => every.has(value));
    expect(
      exported.map(([, value]) => value),
      `${name} exports its own group, the one GROUPS runs, and no other`,
    ).toEqual([groups[group]]);

    // A re-export passes the check above, so the file's own text must define the group it exports.
    const source = readFileSync(join(fileURLToPath(root), name), "utf8");
    for (const [own] of exported) {
      expect(
        source.split("\n").some((line) => line.startsWith(`export const ${own}: Laws = (`)),
        `${name} defines ${own} itself, as \`export const ${own}: Laws = (\``,
      ).toBe(true);
    }
  }

  const elsewhere = new Set<unknown>([...Object.values(Rebase), ...Object.values(Squash)]);
  const own = Object.keys(groups).filter((group) => !elsewhere.has(groups[group]));

  expect(files.toSorted(), "one file for each group that rebase and squash do not hold").toEqual(own.toSorted());
});
