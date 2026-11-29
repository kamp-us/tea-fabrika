import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Match } from "effect";
import fc from "fast-check";
import { beforeEach, describe, expect, it } from "vitest";
import {
  check,
  complete,
  constructor,
  laws,
  parts,
  script,
  slice,
  table,
  word,
  wrap,
} from "./plancheck.test-support.ts";

// Today's tooling: plancheck.sh's --draft and --approved checks. Its table grammar is in plancheck.test.ts.

let compileCache: string | undefined;

beforeEach(() => {
  const folder = mkdtempSync(join(tmpdir(), "pc-node-"));
  compileCache = folder;

  return () => {
    compileCache = undefined;
    rmSync(folder, { recursive: true, force: true });
  };
});

// T321 keeps normal saved-plan reads in plancheck.test.ts. New structure checks run at the approval
// boundary.
const modeCheck = (text: string, mode: "--draft" | "--approved") => {
  const folder = mkdtempSync(join(tmpdir(), "pc-321-"));

  try {
    const path = join(folder, "plan.md");
    writeFileSync(path, Buffer.from(text));
    const words = join(folder, "words");
    writeFileSync(words, "private_generated\n");

    const ran = spawnSync("sh", [script, mode, path], {
      encoding: "utf8",
      timeout: 5_000,
      env: {
        ...process.env,
        FABRIKA_LEAK_WORDS: words,
        NODE_COMPILE_CACHE: process.env.NODE_V8_COVERAGE ? undefined : compileCache,
        TYPESAFE_API_KEY: undefined,
      },
    });

    expect(ran.error).toBeUndefined();
    expect(ran.signal).toBeNull();

    return { code: ran.status, text: ran.stdout + ran.stderr };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
};

const drafted = (body: string) => modeCheck(body, "--draft");

describe("T321 K11 what a draft needs, today's tooling", () => {
  // Plant: count required content inside fences. Each deletion is tried alone.
  parts(3, "K11 requires the opening code block, the laws table and the files table outside fences", (slot) => {
    fc.assert(
      fc.property(word, fc.constantFrom("```", "~~~"), (title, fence) => {
        const body = complete(`\n${title}\n`);
        const good = modeCheck(body, "--draft");
        expect(good.code, good.text).toBe(0);

        for (const part of [
          "```text\nplan -> check -> approve\n```\n",
          `## Laws\n${laws("fc.record: generated inputs")}\n`,
          `## Files\n${table(["File"], [["src/plain.ts"]])}\n`,
        ]) {
          const without = body.replace(part, "");
          expect(without).not.toBe(body);

          const decoy = part.startsWith("```")
            ? "## Example\n```text\nlate opening block\n```"
            : `${fence}md\n${part}\n${fence}`;

          const bad = modeCheck(`${without}\n${decoy}\n`, "--draft");
          expect(bad.code, `${part}\n${bad.text}`).toBe(1);
          expect(bad.text).not.toMatch(/usage:|Traceback|cannot read installed/);
        }
      }),
      slice({ seed: 321, numRuns: 3 }, slot, 3),
    );
  });

  // Plant: ask again for what the draft no longer asks: a version line, an approval line, an estimate, a size
  // with a percent, the records, cannot-tell and open-questions sections, an Existing tools line, an owner column.
  it("scenario: a draft with only the opening block, a laws table and a files table passes, and an approved one too", () => {
    for (const mode of ["--draft", "--approved"] as const) {
      const ran = modeCheck(complete(), mode);
      expect(ran.code, ran.text).toBe(0);
      expect(ran.text).not.toMatch(
        /Plancheck-Version|plan estimate|plan-sha256|existing tools|plan_section_missing|owner/i,
      );
    }

    const code = modeCheck(complete().replace("| src/plain.ts |", "| src/helpers/fresh.ts |"), "--draft");
    expect(code.code, code.text).toBe(0);
  });

  // Plant: scan only table rows. These qualified exam paths appear in prose, lists and fences.
  it("K11 every exam path outside tables needs its own files row", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(".github/workflows/check.yaml", "oxlint-plugins/laws.ts", "vitest.config.ts"),
        fc.constantFrom("prose", "list", "code"),
        (path, place) => {
          const mention = Match.value(place).pipe(
            Match.when("code", () => `\n\`\`\`text\n${path}\n\`\`\``),
            Match.when("list", () => `\n- \`${path}\``),
            Match.orElse(() => `\nChange \`${path}\` here.`),
          );

          const body = complete(mention);
          const bad = modeCheck(body, "--draft");
          expect(bad.code, bad.text).toBe(1);
          expect(bad.text).toContain(path);
          const withRow = body.replace("| src/plain.ts |", `| src/plain.ts |\n| ${path} |`);
          const good = modeCheck(withRow, "--draft");
          expect(good.code, good.text).toBe(0);
        },
      ),
      { seed: 321, numRuns: 6 },
    );
  });
});

describe("T325 K6 plancheck, today's tooling", () => {
  // No domain Schema for draft text. Plant: skip the shared checker or ignore its refusal.
  it("checks every draft addition with leakgrep and preserves clean plans", () => {
    fc.assert(
      fc.property(fc.record({ suffix: word, leak: fc.boolean(), draft: fc.boolean() }), ({ suffix, leak, draft }) => {
        const dir = mkdtempSync(join(tmpdir(), "pc-leak-"));

        try {
          const root = join(dir, "repo"),
            scripts = join(root, ".agents/skills");

          for (const part of ["plan", "lead", "step-commit"]) {
            mkdirSync(join(scripts, part, "scripts"), { recursive: true });
          }

          for (const file of ["plan/scripts/plancheck.sh", "lead/scripts/leakgrep.sh", "step-commit/scripts/exam.py"]) {
            cpSync(join(import.meta.dirname, "../..", file), join(scripts, file));
          }

          cpSync(join(import.meta.dirname, "../../../../exam-paths.json"), join(root, "exam-paths.json"));
          symlinkSync(join(import.meta.dirname, "../../../../node_modules"), join(root, "node_modules"));
          expect(spawnSync("git", ["init", "-q", root]).status).toBe(0);
          const privateWord = `private_${suffix}`;
          const words = join(dir, "words");
          writeFileSync(
            words,
            `${privateWord}\n${"https://github.com/usirin/tea-fabrika".split("/").slice(-2).join("\n")}\n`,
          );
          const plan = join(root, "plan.md");
          writeFileSync(
            plan,
            `# Plan\n\n\`\`\`ts\nconst idea = 1;\n\`\`\`\n\n## Laws\n${laws("fc.record: text")}\n## Files\n${table(["File"], [["src/plain.ts"]])}\nhttps://github.com/usirin/tea-fabrika/pull/532\n${leak ? privateWord : "Safe text."}\n`,
          );

          const run = () =>
            spawnSync("sh", [join(scripts, "plan/scripts/plancheck.sh"), ...(draft ? ["--draft"] : []), plan], {
              cwd: root,
              encoding: "utf8",
              timeout: 5_000,
              env: { ...process.env, FABRIKA_LEAK_WORDS: words, TYPESAFE_API_KEY: undefined },
            });

          const out = run();
          expect(out.error).toBeUndefined();
          expect(out.status, out.stdout + out.stderr).toBe(leak ? 1 : 0);
          writeFileSync(
            join(scripts, "lead/scripts/leakgrep.sh"),
            "#!/bin/sh\necho 'leakgrep: planted refusal' >&2\nexit 1\n",
          );
          expect(run().status).toBe(1);
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }),
      { seed: 325, numRuns: 6 },
    );
  });
});

// 2026-11-11: a tests step looped on laws its box could never finish: a type law with an fc.
// generator, test laws with no run count, a Validation section asking for a typecheck. Measured
// over the saved plans, the kind check hit about 7 false alarms in 15, so all three advise and
// never change the exit code. Edge cases, each a case below:
//   kind: `type`, `lint: why`, `Type` and a wrapped `` `fc.array` `` advise; a `type` generator, a
//         `test` kind, a kind that also names a test, and a table with no kind column do not; both
//         kind headers (`Kind`, `Lint, type or test?`) are read.
//   runs: a test row with fc. and no count advises; `200 runs`, `1 run` and `default runs`
//         anywhere in the row do not; a non-fc generator does not.
//   validation: `--changed`, `changed tests` and `typecheck` in the Validation section advise,
//         fenced commands included; a line naming the lead, CI or the host, or saying no, does not;
//         the same words in another section do not; a legacy plan gets none of the three.
describe("laws and validation advice, today's tooling", () => {
  const advice = (text: string) => text.split("\n").filter((l) => l.startsWith("advice: "));
  const kindHead = fc.constantFrom("Kind", "Lint, type or test?");
  const row = (kind: string, generator: string, plant = "break it") => ["holds", kind, generator, plant];
  const kinded = (head: string, rows: string[][]) => table(["Law", head, "Generator", "Plant"], rows);
  const fcCell = constructor.map((name) => `fc.${name}: generated cases`);

  // Plant: drop the kind check, or let it fail the plan.
  it("property: a type or lint row with an fc. generator advises, and the exit code stays", () => {
    const kind = fc.constantFrom("type", "lint", "lint: source ownership", "Type");
    fc.assert(
      fc.property(kindHead, kind, fcCell, wrap, (head, k, gen, around) => {
        const got = check(kinded(head, [row(k, `${around}${gen}${around}`)]));
        expect(got.code, got.text).toBe(0);
        expect(advice(got.text), got.text).toEqual([
          expect.stringMatching(/^advice: line \d+: a (type|lint) law carries an fc\. generator/),
        ]);
      }),
      { seed: 1111, numRuns: 6 },
    );
  });

  // Plant: read the kind's first word only, so "type and runtime test" advises.
  it("vector: a type generator, a test kind, a kind that names a test and a table with no kind column do not advise", () => {
    const quiet = [
      kinded("Kind", [row("type", "type")]),
      kinded("Kind", [row("lint", "lint")]),
      kinded("Lint, type or test?", [row("test", "fc.record: x", "break it, 100 runs")]),
      kinded("Kind", [row("Type and runtime test", "fc.array: forged fields, default runs")]),
      table(["Law", "Generator", "Plant"], [["holds", "fc.record: x", "break it"]]),
    ];

    for (const body of quiet) {
      const got = check(body);
      expect(got.code, got.text).toBe(0);
      expect(advice(got.text), body).toEqual([]);
    }
  });

  // Plant: require the count in the generator cell only, or drop the singular.
  it("property: a test row with an fc. generator advises unless the row states its runs", () => {
    const runs = fc.constantFrom("", "200 runs", "1 run", "default runs", "Default runs");
    const at = fc.constantFrom("generator", "plant");
    fc.assert(
      fc.property(kindHead, fcCell, runs, at, (head, gen, count, location) => {
        const cells =
          location === "generator"
            ? row("test", count ? `${gen}, ${count}` : gen)
            : row("test", gen, `break it ${count}`);

        const got = check(kinded(head, [cells]));
        expect(got.code, got.text).toBe(0);
        expect(advice(got.text).length, got.text).toBe(count === "" ? 1 : 0);

        if (count === "") {
          expect(advice(got.text)[0]).toContain("states no run count");
        }
      }),
      { seed: 1112, numRuns: 8, examples: [["Kind", "fc.record: x", "", "generator"]] },
    );
    expect(advice(check(kinded("Kind", [row("test", "vector: the five verbs")])).text)).toEqual([]);
  });

  // Plant: read only text outside fences; skip the lead filter; read every section.
  it("vector: the Validation section advises on --changed, changed tests and typecheck, and nothing else does", () => {
    const law = kinded("Kind", [row("test", "fc.record: x, 50 runs")]);

    const told = [
      "- Run `nice -n 19 pnpm exec vitest run --changed origin/main` once.",
      "- Run changed tests once, then one typecheck.",
      "```sh\npnpm typecheck\n```",
    ];

    const quiet = [
      "- The lead runs `--changed` and one typecheck.",
      "- CI runs typecheck.",
      "- No `pnpm typecheck` in a box.",
      "- Run the narrow test file twice.",
    ];

    for (const said of told) {
      const got = check(`${law}\n\n## Validation\n\n${said}\n`);
      expect(got.code, got.text).toBe(0);
      expect(advice(got.text), said).toEqual([expect.stringContaining("the Validation section tells a boxed step")]);
    }

    for (const said of quiet) {
      expect(advice(check(`${law}\n\n## Validation\n\n${said}\n`).text), said).toEqual([]);
    }

    expect(advice(check(`${law}\n\n## Size\n\n- Run one typecheck.\n`).text)).toEqual([]);
  });

  // Ticket 835 pins a quest's scripts: a copy of `.agents/` outside any checkout, so the check must find the repo through MAIN.
  // Plant: always `cd` to the script's own root, and the pinned run fails on "cannot find repository".
  it("scenario: from a pinned copy outside a checkout, the check reads the repo MAIN names", () => {
    const folder = mkdtempSync(join(tmpdir(), "pc-pin-"));

    try {
      const repo = join(import.meta.dirname, "../../../..");
      cpSync(join(repo, ".agents/skills/plan/scripts"), join(folder, ".agents/skills/plan/scripts"), {
        recursive: true,
      });
      cpSync(join(repo, ".agents/skills/lead/scripts"), join(folder, ".agents/skills/lead/scripts"), {
        recursive: true,
      });
      const plan = join(folder, "plan.md");
      writeFileSync(plan, complete(""));
      const words = join(folder, "words");
      writeFileSync(words, "private_generated\n");
      const pinned = join(folder, ".agents/skills/plan/scripts/plancheck.sh");

      const run = (main: string | undefined) =>
        spawnSync("sh", [pinned, "--approved", plan], {
          encoding: "utf8",
          timeout: 20_000,
          cwd: folder,
          env: { ...process.env, FABRIKA_LEAK_WORDS: words, TYPESAFE_API_KEY: undefined, MAIN: main },
        });

      const withMain = run(repo);
      expect(withMain.status, withMain.stdout + withMain.stderr).toBe(0);

      const without = run(undefined);
      expect(without.status).toBe(1);
      expect(without.stderr).toContain("MAIN is not set");
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

// Public pull requests 1921, 1922 and 1942: a generator missed an input class the plan named,
// because the class had no id or its id had no plant, so nothing showed the class was reached.
// Edge cases: an id named only in a Law cell, or only outside `## Generators`, or inside a fence,
// or in `value(s)` or `` `f(x)` ``, is no planted class; an approved plan is not refused.
describe("generator class ids each need a plant, today's tooling", () => {
  const refusals = (text: string) => text.split("\n").filter((l) => l.startsWith("plan classes: "));

  const refusal = (id: string) =>
    `plan classes: class (${id}) under ## Generators is in no laws row's Plant cell; give (${id}) a plant that a generator missing it would let pass`;

  const plan = (ids: readonly string[], planted: readonly string[], decoys = "") => {
    const listed = ids.map((id) => `(${id}) case ${id}`).join("; ");

    const rows = [
      ...planted.map((id) => [`holds for case ${id}`, "fc.record: generated inputs", `drop case ${id}: (${id}) red`]),
      ...ids.filter((id) => !planted.includes(id)).map((id) => [`holds for (${id})`, "fc.string", "break it"]),
    ];

    return complete(`\n## Generators\n\n- **\`text\`**: ${listed}.\n${decoys}`).replace(
      laws("fc.record: generated inputs"),
      table(["Law", "Generator", "Plant"], rows.length ? rows : [["holds", "fc.string", "break it"]]),
    );
  };

  // Plants, each red: drop the classes check; read ids from a row's every cell; read ids from every
  // section; refuse only the first missing id.
  it("property: the draft refuses each listed id that no Plant cell names, and only those", () => {
    const letter = fc.constantFrom(..."abcdefghijklmnopqrstuvwxyz");
    fc.assert(
      fc.property(fc.uniqueArray(letter, { minLength: 1, maxLength: 6 }), fc.nat(), (ids, at) => {
        const planted = ids.slice(0, at % (ids.length + 1));
        const missing = ids.filter((id) => !planted.includes(id));
        const got = drafted(plan(ids, planted));

        expect(got.code, got.text).toBe(missing.length ? 1 : 0);
        expect(refusals(got.text)).toEqual(missing.map(refusal));
      }),
      { seed: 1926, numRuns: 6, examples: [[["a", "b", "c"], 2]] },
    );
  });

  it("vector: words like value(s), fenced ids and ids outside ## Generators are no classes, and approved mode does not refuse", () => {
    const decoys = "- value(s), `f(x)`, ((y))\n\n```text\n(z) fenced\n```\n";
    const quiet = plan(["a"], ["a"], decoys).replace("## Files", "## Notes\nApproval digests (w).\n\n## Files");
    const got = drafted(quiet);
    expect(got.code, got.text).toBe(0);
    expect(refusals(got.text)).toEqual([]);

    const unplanted = plan(["a", "b"], ["a"]);
    expect(refusals(drafted(unplanted).text)).toEqual([refusal("b")]);
    const kept = modeCheck(unplanted, "--approved");
    expect(kept.code, kept.text).toBe(0);
  });
});
