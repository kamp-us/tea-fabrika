// tracked-text.ts, the pass that carries decision 0097's two text rules to the tracked files oxlint does not lint,
// on planted git trees. The generators are the plan's (.kalfa/quests/no-leakgrep-PLAN.md): (g) a binary file holding
// the bytes, a symlink, a JS file oxlint already reads, and (j) an allow entry matching no file and one matching a
// file with no hit. The character is built from its code point here, so this file holds none.
import { afterAll, describe, expect, it } from "@effect/vitest";
import { Array as Arr, Result } from "effect";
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

    expect([...pass.read].toSorted()).toEqual([".oxlintrc.json", ...Object.keys(READ)].toSorted());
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
