import { readFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  allowed,
  cell,
  check,
  complete,
  handoff,
  laws,
  options,
  parts,
  slice,
  table,
  word,
  wrap,
} from "./plancheck.test-support.ts";

// Today's tooling: plancheck.sh's table grammar and exam paths. Its mode checks are in
// plancheck.draft.test.ts.
describe("plancheck, today's tooling", () => {
  // Plant: accept a marked scenario-only row. Keep the parent's generator grammar intact.
  parts(4, "T300 secrets markers require a generated family in the same row", (slot) => {
    fc.assert(
      fc.property(
        fc.record({
          marked: fc.boolean(),
          heads: fc.shuffledSubarray(["Law", "Generator", "Plant"], { minLength: 3, maxLength: 3 }),
          generated: fc.constantFrom(
            "fc.record: flows",
            "fc.array: operations",
            "@demlik/tea/pbt.arbMsgSequence",
            "Effect Arbitrary: Flow",
          ),
          label: fc.constantFrom("vector", "format", "pinned", "scenario"),
        }),
        ({ marked, heads, generated, label }) => {
          for (const [generator, family] of [
            [generated, true],
            [`${label}: outside run`, false],
            ["lint", false],
            ["type", false],
          ] as const) {
            const row: Record<string, string> = {
              Law: `${marked ? "[secrets] " : ""}records hide passes`,
              Generator: generator,
              Plant: "write the pass",
            };

            const body = `${table(heads, [heads.map((h) => row[h]!)])}\n\n${laws("scenario: supplemental outside run")}`;
            const got = handoff(`${body}\n`);
            expect(got.code, got.text).toBe(!marked || family ? 0 : 1);
          }
        },
      ),
      slice(
        {
          ...options,
          seed: 300,
          examples: [
            [
              {
                marked: true,
                heads: ["Law", "Generator", "Plant"],
                generated: "fc.record: flows",
                label: "scenario",
              },
            ],
          ],
        },
        slot,
        4,
      ),
    );
  });

  // Plant: mistake keyboard keys or leak detectors for an explicit secrets marker.
  it("T300 unmarked keyboard and leak-detector laws keep the ordinary grammar", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(
            fc.constantFrom("keyboard key works", "key bindings", "leak detector reports", "ordinary law"),
            allowed,
          ),
          { minLength: 1, maxLength: 4 },
        ),
        (rows) => {
          const got = handoff(
            `${table(
              ["Law", "Generator", "Plant"],
              rows.map(([law, generator]) => [law, generator, "break"]),
            )}\n`,
          );

          expect(got.code, got.text).toBe(0);
        },
      ),
      { ...options, seed: 300, examples: [[[["keyboard key works", "scenario: keyboard run"]]]] },
    );
  });
  // Plant: accept an unknown constructor, or restore the old deny-list.
  it("permitted cells pass and other families fail", () => {
    fc.assert(
      fc.property(cell, wrap, ({ text, pass }, around) => {
        const got = check(laws(` ${around}${text}${around} `));
        expect(got.code, `${text}\n${got.text}`).toBe(pass ? 0 : 1);
      }),
      {
        ...options,
        // pinned: ticket 520's exact broken Generator cells.
        examples: [
          [{ text: "example-based", pass: false }, ""],
          [{ text: "examples(3)", pass: false }, ""],
          [{ text: "TBD", pass: false }, ""],
        ],
      },
    );
  });

  // Plant: split every pipe. Odd backslash runs keep a pipe inside a cell; even runs do not.
  it("escaped pipes preserve columns, empty cells and line numbers", () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(word, fc.integer({ min: 0, max: 3 })), { minLength: 1, maxLength: 4 }),
        fc.shuffledSubarray(["Law", "Generator", "Plant", "Note"], { minLength: 4, maxLength: 4 }),
        fc.boolean(),
        (parts, heads, valid) => {
          const description = parts.map(([text, n]) => `${text}${"\\".repeat(n * 2 + 1)}|tail`).join(" ");

          const row: Record<string, string> = {
            Law: description,
            Generator: valid ? "fc.array: Markdown cells" : "TBD",
            Plant: "split pipes",
            Note: "",
          };

          // Two backslashes leave a real column boundary, then an empty cell.
          const even =
            "| Law | Note | Generator | Plant |\n| --- | --- | --- | --- |\n| slash\\\\| | fc.string | break |";

          const body = `${table(heads, [heads.map((head) => row[head]!)])}\n\n\`\`\`md\n${laws("TBD")}\n\`\`\`\n\n${even}`;
          const got = check(body);
          expect(got.code, got.text).toBe(valid ? 0 : 1);

          if (!valid) {
            expect(got.text).toContain("line 3:");
          }
        },
      ),
      {
        ...options,
        // pinned: ticket 520's escaped \| cell must not move the Generator column.
        examples: [[[["left", 0]], ["Law", "Generator", "Plant", "Note"], false]],
      },
    );
  });

  // Plant: list only backticked spans, as bb7d5a09 does; skip fenced blocks; read a link with a title
  // as one word; or keep `./` or a trailing period on a word.
  // Amendment A10: the listing reads no Markdown. It splits the whole file, fences and link titles
  // included, on whitespace and on punctuation that cannot sit in a repo path, so an exam path is
  // listed wherever it stands and whatever wraps it. A false listing is harmless; a miss is the defect.
  // Amendment A12 replaces A10's list: split on every character outside `A-Z a-z 0-9 . _ / -`, then
  // strip a leading `./`, leading `_`/`-` and trailing `_`/`-`/`.`; a leading `.` stays for dotfiles,
  // and a word also matches with its leading dots removed. Plant: split on a named list of marks, as
  // f9f57901 does, or strip a dotfile's leading `.`.
  parts(6, "every exam path anywhere in the plan is listed, in any context and any wrapping", (slot) => {
    // SAFETY: exam-paths.json is the repo's list of exam rows, each an object with a `glob` string.
    const globs = (
      JSON.parse(readFileSync(join(import.meta.dirname, "../../../../exam-paths.json"), "utf8")) as { glob: string }[]
    ).map((row) => row.glob);

    const literal = globs.filter((glob) => !glob.includes("*"));
    const starred = globs.filter((glob) => glob.includes("*"));
    expect(literal).toContain("package.json");
    expect(starred).toContain("next/apps/fabrika/src/exam/**");
    // A path under a glob: "**" becomes one or more segments, each "*" one word.
    const segments = fc.array(word, { minLength: 1, maxLength: 3 }).map((w) => w.join("/"));

    const under = fc
      .tuple(fc.constantFrom(...starred), segments, fc.array(word, { minLength: 2, maxLength: 2 }))
      .map(([glob, deep, [a, b]]) => glob.replaceAll("**", deep).replace("*", a!).replace("*", b!));

    // Dotfile exam paths, so a leading `.` must survive the stripping (A12).
    const dotfile = fc.oneof(
      fc.constantFrom(".oxlintrc.json", ".oxfmtrc.json"),
      word.map((w) => `.github/${w}.yaml`),
    );

    const examPath = fc.oneof(fc.constantFrom(...literal), under, dotfile);
    // Amendment A12: the wrapping is any character outside the path alphabet `A-Z a-z 0-9 . _ / -`,
    // drawn from all of Unicode, so no named mark is special. A few marks are weighted in.
    const pathChar = /^[A-Za-z0-9._/-]$/;

    const codePoint = (min: number, max: number) =>
      fc
        .integer({ min, max })
        .filter((c) => c < 0xd800 || c > 0xdfff)
        .map((c) => String.fromCodePoint(c))
        .filter((c) => !pathChar.test(c));

    const outside = fc.oneof(
      fc.constantFrom("“", "”", "‘", "’", "~", "!", "#", "`", "<", ">", "|", " ", " ", "😀"),
      codePoint(0, 0x7f),
      codePoint(0x80, 0x10ffff),
    );

    const marks = fc.string({ unit: outside, maxLength: 4 });
    // Runs A12 strips from a word: leading `_` and `-`, trailing `_`, `-` and `.`.
    const leadRun = fc.string({ unit: fc.constantFrom("_", "-"), maxLength: 3 });
    const trailRun = fc.string({ unit: fc.constantFrom("_", "-", "."), maxLength: 3 });

    // How the wrapped word stands: a link's text, target or title, emphasis, an HTML comment.
    const forms = {
      plain: (t: string) => t,
      linkText: (t: string) => `[${t}](README.md)`,
      linkTarget: (t: string) => `[see](${t})`,
      linkAngle: (t: string) => `[see](<${t}>)`,
      linkTitle: (t: string) => `[see](README.md "${t}")`,
      linkTitleSingle: (t: string) => `[see](README.md '${t}')`,
      linkSelfTitle: (t: string, p: string) => `[${t}](${p} "manifest")`,
      emphasis: (t: string) => `*${t}*`,
      strong: (t: string) => `**${t}**`,
      // Amendment A11: a word's leading and trailing `_` are stripped; an inner `_` stays.
      underscore: (t: string) => `_${t}_`,
      doubleUnderscore: (t: string) => `__${t}__`,
      comment: (t: string) => `<!-- ${t} -->`,
    };

    type Form = keyof typeof forms;

    const fileTable = (cells: string[]) => table(["File", "Why", "Note"], [cells]);

    const place = {
      prose: (t: string) => `Before the build, ${t} changes once.`,
      bullet: (t: string) => `- ${t} stays as it is.`,
      heading: (t: string) => `## Why ${t}`,
      fileCell: (t: string) => fileTable([t, "the fix", "none"]),
      whyCell: (t: string) => fileTable(["`src/plain.ts`", `touches ${t}`, "none"]),
      noteCell: (t: string) => fileTable(["`src/plain.ts`", "the fix", `after ${t}`]),
      lawCell: (t: string) => table(["Law", "Generator", "Plant"], [[`holds for ${t}`, "fc.string", "break it"]]),
      otherCell: (t: string) => table(["Law", "Note"], [["holds", `see ${t}`]]),
      fence: (t: string, lang: string) => `\`\`\`${lang}\ncat ${t}\n\`\`\``,
      tildeFence: (t: string, lang: string) => `~~~${lang}\n  "glob": ${t}\n~~~`,
    };

    type Place = keyof typeof place;

    // A pinned case's defaults: no wrapping at all.
    const bare = {
      ticks: false,
      dot: false,
      before: "",
      lead: "",
      dots: 0,
      trail: "",
      after: "",
      lang: "",
    };

    fc.assert(
      fc.property(
        fc.record({
          path: examPath,
          ticks: fc.boolean(),
          dot: fc.boolean(),
          before: marks,
          lead: leadRun,
          dots: fc.nat({ max: 2 }),
          trail: trailRun,
          after: marks,
          // SAFETY: `Object.keys` of the literal `forms` lists exactly its own keys, the Form type.
          form: fc.constantFrom(...(Object.keys(forms) as Form[])),
          // SAFETY: `Object.keys` of the literal `place` lists exactly its own keys, the Place type.
          location: fc.constantFrom(...(Object.keys(place) as Place[])),
          lang: fc.oneof(fc.constantFrom("", "md", "sh", "json", "ts", "text"), word),
        }),
        ({ path, ticks, dot, before, lead, dots, trail, after, form, location, lang }) => {
          const tick = ticks ? "`" : "";
          // A `./` prefix, or a stripped run: leading `_`/`-`, then leading dots on a path that is
          // not a dotfile (A12 matches a word with its leading dots removed).
          const head = dot ? "./" : `${lead}${path.startsWith(".") ? "" : ".".repeat(dots)}`;
          const token = `${before}${tick}${head}${path}${trail}${tick}${after}`;
          const body = place[location](forms[form](token, path), lang);
          const got = check(body);
          expect(got.text, `${body}\n${got.text}`).toContain(`exam path named: ${path}\t`);
        },
      ),
      slice(
        {
          ...options,
          numRuns: 96,
          examples: [
            // pinned: ticket 520 review round 6, a link title. The build-owned cell
            // [package.json](package.json "manifest") was missed by both checks at bb7d5a09.
            [{ ...bare, path: "package.json", form: "linkSelfTitle", location: "fileCell" }],
            // pinned: ticket 520 review round 6, a fenced block holding package.json was never
            // listed at bb7d5a09.
            [{ ...bare, path: "package.json", form: "plain", location: "fence", lang: "sh" }],
            // pinned: ticket 520 amendment A11, underscore emphasis around a path with an inner
            // underscore. _allowed_signers_ was not listed at bb7d5a09; the path is now under fixtures/next/**.
            [{ ...bare, path: "fixtures/next/sshsig/allowed_signers", form: "underscore", location: "prose" }],
            // pinned: ticket 520 review round 5, [`package.json`](package.json) in a build-owned
            // cell printed "no exam paths named" at 2e25c4e7.
            [
              {
                ...bare,
                path: "package.json",
                ticks: true,
                before: "[",
                after: "](package.json)",
                form: "plain",
                location: "fileCell",
              },
            ],
            // pinned: ticket 520 review round 7, three cells that printed "no exam paths named" at
            // f9f57901: ~~package.json~~, “package.json” and <!--package.json-->.
            [
              {
                ...bare,
                path: "package.json",
                before: "~~",
                after: "~~",
                form: "plain",
                location: "fileCell",
              },
            ],
            [
              {
                ...bare,
                path: "package.json",
                before: "“",
                after: "”",
                form: "plain",
                location: "fileCell",
              },
            ],
            [
              {
                ...bare,
                path: "package.json",
                before: "<!",
                lead: "--",
                trail: "--",
                after: ">",
                form: "plain",
                location: "fileCell",
              },
            ],
          ],
        },
        slot,
        6,
      ),
    );
  });

  // Plant: split a path cell on commas only, as the build did after bfd35fb0; drop a several-word item
  // with a bare non-exam name as a sentence, as ebb2cca5 does; ignore the possessive qualifier; keep
  // the punctuation around a word, or let any possessive trigger the exception, as d1686a3b does; read a
  // Markdown link as one word, as 2e25c4e7 does.
  // Amendment A8: every exam path in a path cell counts, whatever words surround it, unless the cell
  // names another package with a possessive (`<name>'s`); then only qualified paths (with a "/") count.
  // Amendment A9: punctuation around a word is stripped first, and a possessive of a word meaning this
  // repository does not trigger the exception.
  it("every exam path in a path cell counts as listed unless a possessive names another package", () => {
    // Extensionless exam paths come from the exam list itself: every glob with no "." and no "/" (none today).
    // SAFETY: exam-paths.json is the repo's list of exam rows, each an object with a `glob` string.
    const globs = (
      JSON.parse(readFileSync(join(import.meta.dirname, "../../../../exam-paths.json"), "utf8")) as {
        glob: string;
      }[]
    ).map((row) => row.glob);

    const bare = globs.filter((glob) => !/[./]/.test(glob));

    const exam = [
      "package.json",
      "vitest.config.ts",
      "exam-paths.json",
      ".github/workflows/check.yaml",
      "oxlint-plugins/laws.ts",
      ...bare,
    ];

    const plainPaths = [
      "src/plain.ts",
      "README.md",
      "tsconfig.json",
      "packages/pipeline/package.json",
      "Makefile",
      "LICENSE",
    ];

    // Generated plain words cannot be an exam path: no ".", "/", "_" or "'".
    const term = fc.oneof(fc.constantFrom(...exam, ...plainPaths), word);

    // A9's punctuation, each kind put around one word.
    const wraps = {
      none: (w: string) => w,
      backticks: (w: string) => `\`${w}\``,
      brackets: (w: string) => `[${w}]`,
      parentheses: (w: string) => `(${w})`,
      doubleQuotes: (w: string) => `"${w}"`,
      singleQuotes: (w: string) => `'${w}'`,
      comma: (w: string) => `${w},`,
      semicolon: (w: string) => `${w};`,
      colon: (w: string) => `${w}:`,
      period: (w: string) => `${w}.`,
      // Markdown links, review round 5: the path in the link's text, its target, or both.
      linkCode: (w: string) => `[\`${w}\`](${w})`,
      linkSelf: (w: string) => `[${w}](${w})`,
      linkText: (w: string) => `[text](${w})`,
      linkDot: (w: string) => `[\`${w}\`](./${w})`,
    };

    type Wrap = keyof typeof wraps;

    // SAFETY: `Object.keys` of the literal `wraps` lists exactly its own keys, the Wrap type.
    const wrap = fc.constantFrom(...(Object.keys(wraps) as Wrap[]));

    // Any letter case, as a plan writer might type it.
    const anyCase = (base: fc.Arbitrary<string>) =>
      fc
        .tuple(base, fc.array(fc.boolean(), { minLength: 12, maxLength: 12 }))
        .map(([w, ups]) => [...w].map((c, i) => (ups[i] ? c.toUpperCase() : c.toLowerCase())).join(""));

    const thisRepo = ["repository", "repo", "root", "project", "workspace", "monorepo", "top-level"];

    const ownerName = fc.oneof(
      anyCase(fc.constantFrom("Counter", "Libfabrika", "pipeline")),
      anyCase(word.filter((w) => !thisRepo.includes(w))),
    );

    // A plan that holds one files table, whose path cell is `cell`, and nothing else: `--draft` then
    // names each exam path the whole file mentions that the table does not list.
    const planWith = (cell: string) =>
      handoff(
        `${complete().replace(table(["File"], [["src/plain.ts"]]), table(["File", "Why"], [[cell, "the fix"]]))}\n`,
        true,
      );

    fc.assert(
      fc.property(
        fc.record({
          picked: fc.uniqueArray(fc.record({ path: term, wrap }), {
            minLength: 1,
            maxLength: 5,
            selector: (entry) => entry.path,
          }),
          separators: fc.array(fc.constantFrom(", ", ",", "; ", ";", " and ", " ", ", and ", "<br>", " for the "), {
            minLength: 4,
            maxLength: 4,
          }),
          // A possessive put before one of the words: another package's, as in "Counter's
          // package.json", or this repository's, as in "the repository's package.json".
          possessive: fc.option(
            fc.oneof(
              fc.record({ repo: fc.constant(false), name: ownerName, at: fc.nat({ max: 4 }) }),
              fc.record({
                repo: fc.constant(true),
                name: anyCase(fc.constantFrom(...thisRepo)),
                at: fc.nat({ max: 4 }),
              }),
            ),
            { nil: undefined },
          ),
        }),
        ({ picked, separators, possessive }) => {
          const words = picked.map(({ path, wrap }) => wraps[wrap](path));

          if (possessive) {
            const at = possessive.at % words.length;
            words[at] = `${possessive.name}'s ${words[at]}`;
          }

          const other = possessive !== undefined && !possessive.repo;
          const cell = words.reduce((joined, p, i) => `${joined}${separators[i - 1]}${p}`);
          const named = picked.map((e) => e.path).filter((p) => exam.includes(p));
          const counted = named.filter((p) => !other || p.includes("/"));
          const ran = planWith(cell);
          expect(ran.code, `${cell}\n${ran.text}`).toBe(counted.length < named.length ? 1 : 0);

          for (const path of named) {
            expect(
              ran.text.includes(`plan files: exam path missing from files table: ${path}`),
              `${path} in ${cell}\n${ran.text}`,
            ).toBe(!counted.includes(path));
          }
        },
      ),
      {
        ...options,
        examples: [
          // pinned: ticket 520 review round 4, semicolon-separated paths in a path cell.
          [
            {
              picked: [
                { path: "package.json", wrap: "backticks" },
                { path: "vitest.config.ts", wrap: "backticks" },
              ],
              separators: ["; ", "; ", "; ", "; "],
              possessive: undefined,
            },
          ],
          // pinned: ticket 520 review round 3, `Makefile and package.json` in one cell.
          [
            {
              picked: [
                { path: "Makefile", wrap: "none" },
                { path: "package.json", wrap: "none" },
              ],
              separators: [" and ", " and ", " and ", " and "],
              possessive: undefined,
            },
          ],
          // pinned: ticket 520 review round 4, punctuation hid an exam path (amendment A9).
          [
            {
              picked: [
                { path: "Makefile", wrap: "none" },
                { path: "package.json", wrap: "parentheses" },
              ],
              separators: [" and ", " and ", " and ", " and "],
              possessive: undefined,
            },
          ],
          // pinned: ticket 520 review round 4, any possessive triggered the other-package exception.
          // `the repository's package.json` must count (amendment A9).
          [
            {
              picked: [
                { path: "the", wrap: "none" },
                { path: "package.json", wrap: "none" },
              ],
              separators: [" ", " ", " ", " "],
              possessive: { repo: true, name: "repository", at: 1 },
            },
          ],
          // pinned: ticket 520 review round 5, a Markdown link hid an exam path.
          [
            {
              picked: [{ path: "package.json", wrap: "linkCode" }],
              separators: [" ", " ", " ", " "],
              possessive: undefined,
            },
          ],
          // pinned: ticket 520, another package's own package.json is no row for this repo's.
          [
            {
              picked: [{ path: "package.json", wrap: "none" }],
              separators: [" ", " ", " ", " "],
              possessive: { repo: false, name: "Counter", at: 0 },
            },
          ],
        ],
      },
    );
  });
});
