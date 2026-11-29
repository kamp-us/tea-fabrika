// tracked-text.ts, the pass that carries decision 0097's two text rules to the tracked files oxlint does not lint,
// on planted git trees. The generators are the plan's (.kalfa/quests/no-leakgrep-PLAN.md): (g) a binary file holding
// the bytes, a symlink, a JS file oxlint already reads, and (j) an allow entry matching no file and one matching a
// file with no hit. The character is built from its code point here, so this file holds none.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "@effect/vitest";
import { Array as Arr, Result } from "effect";
import * as fc from "fast-check";
import { CONFIG } from "./config.ts";
import { trees } from "./tracked-text.test-support.ts";
import { trackedText } from "./tracked-text.ts";

const DASH = String.fromCodePoint(0x2014);

const made = trees();

afterAll(made.remove);

/** A config of the two rules alone, with the repo's own ignore globs for fixtures and vendor, and these allow lists. */
const config = (dash: ReadonlyArray<string> = [], home: ReadonlyArray<string> = []) =>
  JSON.stringify({
    ignorePatterns: ["**/fixtures/**", "vendor/**"],
    rules: {
      "fabrika/no-em-dash": ["error", { allow: dash }],
      "fabrika/no-home-path": ["error", { allow: home }],
    },
  });

const line = `one ${DASH} two\n`;

/** Every kind of tracked file, each holding one em dash: the ones the pass reads, and the ones it skips. */
const READ = {
  "docs/a.md": line,
  "data/b.json": `{ "a": "${DASH}" }\n`,
  "conf/c.yaml": `a: ${DASH}\n`,
  "bin/d.sh": `echo ${DASH}\n`,
  "notes.txt": line,
  "fixtures/e.ts": `export const e = "${DASH}";\n`,
  "vendor/f.js": `// ${DASH}\n`,
  "patches/g.patch": `+${DASH}\n`,
};

const SKIPPED = {
  "src/linted.ts": `export const x = "${DASH}";\n`,
  "src/linted.mjs": `// ${DASH}\n`,
  "src/linted.tsx": `// ${DASH}\n`,
  "bin/blob.bin": Uint8Array.from([...new TextEncoder().encode(line), 0, 1, 2]),
  "bin/latin.txt": Uint8Array.from([0x61, 0xe9, 0x20, ...new TextEncoder().encode(line)]),
};

describe("T1: the pass reads each tracked text file oxlint does not lint, once, and skips binary files and symlinks", () => {
  // scenario: each file kind of the pass's reach and each skip case, one tree. Plants, each run once in a scratch
  // copy: read JS and TS files too, (g) red; read binary files (no NUL or UTF-8 check), (g) red; read only
  // Markdown, (d) red.
  it("scenario: a whole run reads every text file but the linted, binary, linked and untracked ones, each with its one hit", () => {
    const root = made.tree({
      files: { ...READ, ...SKIPPED },
      links: { "docs/link.md": "a.md" },
      untracked: { "docs/untracked.md": line },
      config: config(),
    });

    const pass = Result.getOrThrow(trackedText(root));

    expect([...pass.read].toSorted()).toEqual(Object.keys(READ).toSorted());
    expect(Arr.map(pass.hits, (h) => `${h.file}:${h.line} ${h.rule}`).toSorted()).toEqual(
      Arr.map(Object.keys(READ), (file) => `${file}:1 fabrika/no-em-dash`).toSorted(),
    );
    expect(pass.stale).toEqual([]);
  });

  it("scenario: a run on paths reads only the text files under them, and checks no allow entry", () => {
    const root = made.tree({
      files: { ...READ, ...SKIPPED },
      config: config(["nowhere/**"]),
    });

    const pass = Result.getOrThrow(trackedText(root, ["docs", "bin/d.sh", "src", "bin/blob.bin"]));

    expect([...pass.read].toSorted()).toEqual(["bin/d.sh", "docs/a.md"]);
    expect(pass.stale).toEqual([]);
  });
});

describe("T2: a stale allow entry fails a whole run and names it", () => {
  // scenario: both stale cases (j) beside an entry that is not stale, in one tree. Plant, run once: never check
  // staleness, (j) red.
  it("scenario: an entry matching no file and one matching only files with no hit of its own rule are both named", () => {
    const root = made.tree({
      files: {
        // A home path and no em dash: the em dash entry for it is stale though the other rule hits there.
        "docs/clean.md": `cd ${"/home/"}a/work\n`,
        "docs/dashed.md": line,
      },
      config: config(["docs/gone/**", "docs/clean.md", "docs/dashed.md"], ["docs/clean.md"]),
    });

    const whole = Result.getOrThrow(trackedText(root));

    expect(whole.stale).toHaveLength(2);
    expect(Arr.filter(whole.stale, (s) => s.includes("fabrika/no-em-dash") && s.includes("docs/gone/**"))).toHaveLength(
      1,
    );
    expect(
      Arr.filter(whole.stale, (s) => s.includes("fabrika/no-em-dash") && s.includes("docs/clean.md")),
    ).toHaveLength(1);
    // The allowed files give no hit for their own rule: the em dash list holds both, the home path list the clean one.
    expect(whole.hits).toEqual([]);
    expect(Result.getOrThrow(trackedText(root, ["docs"])).stale).toEqual([]);
  });

  it("scenario: a tree whose git cannot list its files fails, never reads as clean", () => {
    const root = made.tree({ files: { "docs/a.md": line }, config: config() });

    expect(Result.isFailure(trackedText(`${root}/missing`))).toBe(true);
  });
});

const ROOT = join(import.meta.dirname, "..");

/** `lint.ts` and the rules copied into a planted tree, its modules linked, and a path run of it there. */
const linting = (root: string) => {
  mkdirSync(join(root, "oxlint-plugins"), { recursive: true });

  for (const entry of readdirSync(join(ROOT, "oxlint-plugins"), { withFileTypes: true })) {
    // The package's own lint config stays out: a planted tree holds one config, at its top.
    if (entry.isFile() && entry.name !== CONFIG) {
      copyFileSync(join(ROOT, "oxlint-plugins", entry.name), join(root, "oxlint-plugins", entry.name));
    }
  }

  symlinkSync(join(ROOT, "oxlint-plugins", "node_modules"), join(root, "oxlint-plugins", "node_modules"));
  symlinkSync(join(ROOT, "node_modules"), join(root, "node_modules"));
  symlinkSync(join(ROOT, "vendor"), join(root, "vendor"));

  return (paths: ReadonlyArray<string>) => {
    const ran = spawnSync(process.execPath, [join(root, "oxlint-plugins/lint.ts"), ...paths], {
      cwd: root,
      encoding: "utf8",
      timeout: 60_000,
    });

    expect(ran.error).toBeUndefined();

    return { status: ran.status, out: `${ran.stdout}${ran.stderr}` };
  };
};

/** The text files a path run is given alone: every kind the pass reads, a JS file the config ignores among them. */
const TEXT_FILES = ["README.md", "docs/a.md", "data/b.json", "conf/c.yaml", "bin/d.sh", "notes.txt", "fixtures/e.ts"];

/** One line of a planted file: plain words, or words around an em dash or a home path. */
const textLine = fc.tuple(
  fc.constantFrom("none", "fabrika/no-em-dash", "fabrika/no-home-path"),
  fc.stringMatching(/^[a-z]{1,6}$/),
);

const written = ([rule, word]: readonly [string, string]) =>
  rule === "fabrika/no-em-dash"
    ? `${word} ${DASH} ${word}`
    : rule === "fabrika/no-home-path"
      ? `cd ${"/home/"}${word}/x`
      : word;

/** The cases T3 draws, each a lint.ts start of about a second, past its two pinned examples. */
const T3_RUNS = 6;

describe("T3: a lint.ts path run on files oxlint does not read runs the text pass and exits by it", () => {
  // Plan A3 (.kalfa/quests/no-leakgrep-PLAN.md, Amendment 2). Plant, run once in a scratch copy: lint.ts at 4adfe0d,
  // which gives the paths to oxlint alone and exits 2 "No files found to lint" before the pass, red.
  // Its two pinned examples hold a clean run and a run with a hit, so both exits are reached at any case count.
  it("property: drawn text files alone exit 1 naming each hit's file, line and rule, or 0 with none", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.constantFrom(...TEXT_FILES), { minLength: 1, maxLength: 3 }),
        fc.array(fc.array(textLine, { minLength: 1, maxLength: 4 }), { minLength: 3, maxLength: 3 }),
        (files, bodies) => {
          const planted = Object.fromEntries(
            files.map((file, i) => [file, `${Arr.join(Arr.map(bodies[i] ?? [], written), "\n")}\n`]),
          );

          const expected = files.flatMap((file, i) =>
            Arr.filterMap(bodies[i] ?? [], ([rule], at) =>
              rule === "none" ? Result.failVoid : Result.succeed(`${file}:${at + 1} ${rule}`),
            ),
          );

          const lint = linting(made.tree({ files: planted, config: config() }));
          const ran = lint(files);

          const named = Arr.filterMap(ran.out.split("\n"), (line) => {
            const m = /^(\S+):(\d+):\d+: .* \((fabrika\/[a-z-]+)\)$/.exec(line);

            return m ? Result.succeed(`${m[1]}:${m[2]} ${m[3]}`) : Result.failVoid;
          });

          expect(ran.out).not.toContain("No files found to lint");
          expect(named.toSorted(), ran.out).toEqual(expected.toSorted());
          expect(ran.status, ran.out).toBe(expected.length === 0 ? 0 : 1);
        },
      ),
      {
        numRuns: T3_RUNS,
        examples: [
          // pinned: the review of 4adfe0d, `lint.ts README.md` exited 2 before the pass, with a hit and with none.
          [["README.md"], [[["fabrika/no-em-dash", "one"]], [], []]],
          [["README.md"], [[["none", "one"]], [], []]],
        ],
      },
    );
  }, 120_000);
});

/** A rule's level as `oxlint.config.ts` may write it, and whether it turns the rule on. */
const LEVELS: ReadonlyArray<readonly [unknown, boolean]> = [
  ["error", true],
  ["warn", true],
  [2, true],
  [1, true],
  ["off", false],
  [0, false],
  [undefined, false],
];

/** The cases T4 draws, each one planted tree. */
const T4_RUNS = 40;

describe("T4: the pass runs no rule the config turns off", () => {
  // Plan A4. Plant, run once in a scratch copy: tracked-text.ts:83's off check replaced by `false`, so a rule turned
  // off still runs in the pass, red.
  it("property: each rule fires in the pass exactly when its drawn level turns it on, bare or with options", () => {
    const reached = new Set<string>();
    let drawn = 0;

    fc.assert(
      fc.property(
        fc.constantFrom(...LEVELS),
        fc.constantFrom(...LEVELS),
        fc.boolean(),
        ([dash, dashOn], [home, homeOn], withOptions) => {
          const level = (at: unknown) => (at === undefined ? undefined : withOptions ? [at, { allow: [] }] : at);

          const rules = Object.fromEntries(
            Arr.filter(
              [
                ["fabrika/no-em-dash", level(dash)],
                ["fabrika/no-home-path", level(home)],
              ] as const,
              ([, at]) => at !== undefined,
            ),
          );

          const root = made.tree({
            files: { "docs/a.md": `one ${DASH} two\ncd ${"/home/"}a/work\n` },
            config: JSON.stringify({ rules }),
          });

          const pass = Result.getOrThrow(trackedText(root));

          drawn += 1;
          reached.add(`${dashOn} ${homeOn}`);
          expect(Arr.map(pass.hits, (h) => h.rule).toSorted()).toEqual(
            [...(dashOn ? ["fabrika/no-em-dash"] : []), ...(homeOn ? ["fabrika/no-home-path"] : [])].toSorted(),
          );
        },
      ),
      { numRuns: T4_RUNS, seed: 97 },
    );

    // A capped run draws too few cases to reach every pair of levels, so only a full run reads the tally; both numbers are asserted.
    const cap = Number(process.env.MUTATE_RUNS) || T4_RUNS;

    expect(drawn, "T4 drew its cases").toBe(Math.min(T4_RUNS, cap));
    expect(drawn >= T4_RUNS, "T4's reach is read at full depth only").toBe(cap >= T4_RUNS);

    if (drawn >= T4_RUNS) {
      expect([...reached].toSorted()).toEqual(["false false", "false true", "true false", "true true"]);
    }
  });
});
