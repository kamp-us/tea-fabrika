import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

const script = process.env.T318_SKILLSCHECK_SCRIPT ?? join(import.meta.dirname, "skillscheck.sh");

/** The skills every generated tree holds first: one source and one link each. */
const BASE: ReadonlyArray<string> = ["review", "lead", "plan"];

const skill = (dir: string, name: string) => {
  mkdirSync(join(dir, ".agents/skills", name), { recursive: true });
  writeFileSync(join(dir, ".agents/skills", name, "SKILL.md"), `# ${name}\n`);
  mkdirSync(join(dir, ".claude/skills"), { recursive: true });
  const alias = join(dir, ".claude/skills", name);
  rmSync(alias, { recursive: true, force: true });
  symlinkSync(`../../.agents/skills/${name}`, alias);
};

const tree = (dir: string) => {
  for (const name of BASE) {
    skill(dir, name);
  }
};

const run = (dir: string) =>
  spawnSync("sh", [script, dir], {
    encoding: "utf8",
    timeout: 5_000,
    env: { ...process.env, TYPESAFE_API_KEY: undefined },
  });

const name = fc.stringMatching(/^[a-z][a-z0-9-]{0,10}$/);

const states = ["relative", "absolute", "missing", "copy", "dangling", "wrong", "cycle"] as const;

type State = (typeof states)[number];

describe("skillscheck, today's tooling", () => {
  // Plant: accept a copy, a dangling link or a link to another skill as a link to its own source.
  it("T300 generated source trees require links resolving to their own source", () => {
    let clean = 0,
      refused = 0;

    fc.assert(
      fc.property(
        fc.record({
          names: fc.uniqueArray(name, { minLength: 2, maxLength: 4 }),
          states: fc.array(fc.constantFrom(...states), { minLength: 1, maxLength: 4 }),
          space: fc.boolean(),
        }),
        ({ names, states: generated, space }) => {
          // Each input also checks every refusal alone, so another bad alias cannot hide it.
          for (const chosen of [[...generated], ...states.map((s) => [s])]) {
            const dir = mkdtempSync(join(tmpdir(), space ? "skill tree " : "skill-tree-"));

            try {
              tree(dir);
              const sources = join(dir, ".agents/skills");
              const aliases = join(dir, ".claude/skills");

              for (const n of names) {
                mkdirSync(join(sources, n), { recursive: true });

                if (!BASE.includes(n)) {
                  writeFileSync(join(sources, n, "SKILL.md"), `# ${n}\n`);
                }
              }

              const actual: State[] = [];

              for (const [i, n] of names.entries()) {
                const state = chosen[i] ?? "relative";
                actual.push(state);

                const source = join(sources, n),
                  alias = join(aliases, n);

                rmSync(alias, { recursive: true, force: true });

                switch (state) {
                  case "relative":
                    symlinkSync(relative(aliases, source), alias);
                    break;
                  case "absolute":
                    symlinkSync(source, alias);
                    break;
                  case "copy":
                    cpSync(source, alias, { recursive: true });
                    break;
                  case "dangling":
                    symlinkSync("../../.agents/skills/_absent", alias);
                    break;
                  case "wrong":
                    symlinkSync(relative(aliases, join(sources, names[(i + 1) % names.length]!)), alias);
                    break;
                  case "cycle":
                    symlinkSync(n, alias);
                    break;
                  case "missing":
                    break;
                }
              }

              // Source folders without SKILL.md and unrelated Claude-only skills are ignored.
              mkdirSync(join(sources, "_not-a-skill"));
              mkdirSync(join(aliases, "_claude-only"));
              writeFileSync(join(aliases, "_claude-only/SKILL.md"), "# Local\n");

              const ran = spawnSync("sh", [script], {
                cwd: dir,
                encoding: "utf8",
                timeout: 5_000,
                env: { ...process.env, TYPESAFE_API_KEY: undefined },
              });

              expect(ran.error).toBeUndefined();
              expect(ran.signal).toBeNull();
              const bad = actual.flatMap((s, i) => (s === "relative" || s === "absolute" ? [] : [names[i]!]));
              expect(ran.status, ran.stdout + ran.stderr).toBe(bad.length ? 1 : 0);

              for (const n of bad) {
                expect(ran.stderr).toContain(`.claude/skills/${n}:`);
              }

              if (!bad.length) {
                expect(ran.stdout).toContain(`${new Set([...names, ...BASE]).size} shared skills`);
              }

              if (bad.length) {
                refused++;
              } else {
                clean++;
              }
            } finally {
              rmSync(dir, { recursive: true, force: true });
            }
          }
        },
      ),
      { seed: 300, numRuns: 8 },
    );
    console.info(`T300 skillscheck: ${clean} clean trees accepted, ${refused} bad trees refused, 0 false alarms`);
  });
});

describe("ticket 1248, a skill may not name a script that is not there", () => {
  const extension = fc.constantFrom("sh", "ts", "mjs", "py");

  const doc = fc.constantFrom(
    ".agents/skills/review/SKILL.md",
    ".agents/skills/lead/SKILL.md",
    ".agents/skills/plan/references/design.md",
  );

  // The fixture's lead skill names land.ts, so a tree with a scripts folder holds it.
  const scripts = (dir: string) => {
    mkdirSync(join(dir, ".agents/skills/lead/scripts"), { recursive: true });
    writeFileSync(join(dir, ".agents/skills/lead/scripts/land.ts"), "");
  };

  const lines = (before: number, text: string, fenced: boolean) => [
    ...Array.from({ length: before }, () => "Plain prose."),
    ...(fenced ? ["```sh", text, "```"] : [text]),
  ];

  // Plant: drop the existence test, and a deleted script passes.
  it("a missing script path fails with its file, line and path; a present one passes", () => {
    fc.assert(
      fc.property(
        fc.record({
          file: doc,
          base: name,
          ext: extension,
          before: fc.nat(3),
          fenced: fc.boolean(),
          exists: fc.boolean(),
        }),
        ({ file, base, ext, before, fenced, exists }) => {
          const dir = mkdtempSync(join(tmpdir(), "script-path-"));

          try {
            tree(dir);
            const path = `.agents/skills/lead/scripts/${base}.${ext}`;
            scripts(dir);

            if (exists) {
              writeFileSync(join(dir, path), "");
            }

            mkdirSync(join(dir, file, ".."), { recursive: true });
            const own = file.endsWith("SKILL.md") ? readFileSync(join(dir, file), "utf8") : "";
            const text = lines(before, `Run \`node ${path} --flag\`, then stop.`, fenced);
            writeFileSync(join(dir, file), `${own}\n${text.join("\n")}\n`);

            const got = run(dir);
            const line = own.split("\n").length + before + (fenced ? 2 : 1);

            expect(got.status, got.stderr).toBe(exists ? 0 : 1);
            expect(got.stderr.includes(`${file}:${line}: names a script that is not there: ${path}`)).toBe(!exists);
          } finally {
            rmSync(dir, { recursive: true, force: true });
          }
        },
      ),
      { seed: 1248, numRuns: 25 },
    );
  });

  // scenario: the rule for placeholders and for sentence punctuation, and the links-only tree.
  it("scenario: a placeholder path is skipped, a path ending a sentence is read, a tree with no scripts folder is not checked", () => {
    const dir = mkdtempSync(join(tmpdir(), "script-path-"));

    try {
      tree(dir);
      const file = join(dir, ".agents/skills/review/SKILL.md");
      const own = readFileSync(file, "utf8");
      writeFileSync(file, `${own}\nSee .agents/skills/lead/scripts/gone.ts.\n`);
      expect(run(dir).status, "no scripts folder").toBe(0);

      scripts(dir);
      const got = run(dir);
      expect(got.status).toBe(1);
      expect(got.stderr).toContain("names a script that is not there: .agents/skills/lead/scripts/gone.ts\n");

      writeFileSync(
        file,
        `${own}\nRun .agents/skills/<skill>/scripts/x.sh or .agents/skills/lead/scripts/*.ts or .agents/skills/lead/scripts/$NAME.ts.\n`,
      );
      expect(run(dir).status).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
