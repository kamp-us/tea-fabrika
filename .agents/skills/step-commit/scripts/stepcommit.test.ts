import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

// Today's tooling. Git and oxfmt are real. K4 tests which changes may reach a commit at all.
const root = resolve(import.meta.dirname, "../../../..");

const script = join(import.meta.dirname, "stepcommit.sh");

const word = fc.stringMatching(/^[a-z][a-z0-9]{1,8}$/);

const options = { seed: 321, numRuns: 3, endOnFailure: true };

const each = <A>(values: readonly A[], check: (value: A) => void) => {
  const errors: Error[] = [];

  for (const value of values) {
    try {
      check(value);
    } catch (cause) {
      errors.push(
        new Error(`${JSON.stringify(value)}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause }),
      );
    }
  }

  if (errors.length) {
    throw new AggregateError(errors, errors.map((e) => e.message).join("\n"));
  }
};

/** A step to commit as. */
type Step = "tests" | "build" | "mutation" | "lead" | "fix";

const put = (path: string, value: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, value);
};

const withRepo = (f: (r: Repo) => void) => {
  const r = new Repo();

  try {
    f(r);
  } finally {
    rmSync(r.dir, { recursive: true, force: true });
  }
};

class Repo {
  readonly dir = mkdtempSync(join(tmpdir(), "sc321-"));
  readonly repo = join(this.dir, "one");
  readonly env: NodeJS.ProcessEnv;
  readonly base: string;

  constructor() {
    const bin = join(this.dir, "bin");
    mkdirSync(this.repo, { recursive: true });
    mkdirSync(bin);
    this.env = {
      HOME: this.dir,
      PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
      TMPDIR: this.dir,
      FABRIKA_COAUTHOR: "Person <person@example.test>",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "fixture",
      GIT_AUTHOR_EMAIL: "fixture@example.test",
      GIT_COMMITTER_NAME: "fixture",
      GIT_COMMITTER_EMAIL: "fixture@example.test",
      T321_CALLS: join(this.dir, "calls"),
    };

    // The publisher (0134) records its arguments, and fails when T134_PUBLISH says "fail".
    const publish = String.raw`
const fs=require("node:fs");
fs.appendFileSync(process.env.T321_CALLS,JSON.stringify(["publish",...process.argv.slice(2)])+"\n");
if(process.env.T134_PUBLISH==="fail"){console.log("publish: refused: push rejected");process.exit(1);}
console.log("publish: pushed");
`;

    writeFileSync(join(bin, "publish"), `#!${process.execPath}\n${publish}`, { mode: 0o755 });
    this.env.STEPCOMMIT_PUBLISHER = join(bin, "publish");

    // The linter stands as a stub: it records the paths it was given in its own file, and T_LINT=fail makes it print one finding and exit 1.
    // One test below runs the repo's real one.
    const lint = String.raw`
const fs=require("node:fs");
fs.appendFileSync(process.env.T321_LINT_CALLS,JSON.stringify(process.argv.slice(2))+"\n");
if(process.env.T_LINT==="fail"){console.log("src/owned.ts:1:1 eslint(no-debugger) fixture finding");console.log("oxlint: 1 blocking, 0 advice");process.exit(1);}
`;

    writeFileSync(join(bin, "lint"), `#!${process.execPath}\n${lint}`, { mode: 0o755 });
    this.env.STEPCOMMIT_LINTER = join(bin, "lint");
    this.env.T321_LINT_CALLS = join(this.dir, "lint-calls");
    symlinkSync(join(root, "node_modules/.bin/oxfmt"), join(bin, "oxfmt"));
    this.git("init", "-q", "-b", "fabrikalfa/one", `--separate-git-dir=${join(this.dir, "gitdata")}`);
    put(join(this.dir, "gitdata/info/exclude"), "node_modules/\n");
    mkdirSync(join(this.repo, "node_modules/.bin"), { recursive: true });
    symlinkSync(join(root, "node_modules/.bin/oxfmt"), join(this.repo, "node_modules/.bin/oxfmt"));
    put(join(this.repo, "exam-paths.json"), readFileSync(join(root, "exam-paths.json"), "utf8"));
    put(join(this.repo, ".oxfmtrc.json"), '{"useTabs":true,"printWidth":100}\n');

    for (const path of [
      "src/owned.ts",
      "src/owned.tsx",
      "src/foreign.ts",
      "src/old.ts",
      ".agents/skills/lead/scripts/fixture.test.ts",
    ]) {
      put(join(this.repo, path), 'export const value = "before";\n');
    }

    this.git("add", "--all");
    this.git("commit", "-q", "-m", "base");
    this.base = this.git("rev-parse", "HEAD").trim();
  }

  call(cmd: string, args: string[]) {
    const r = spawnSync(cmd, args, {
      cwd: this.repo,
      env: this.env,
      encoding: "utf8",
      timeout: 10_000,
    });

    expect(r.error).toBeUndefined();

    return { code: r.status, text: r.stdout + r.stderr, stdout: r.stdout };
  }

  git(...args: string[]) {
    const r = this.call("/usr/bin/git", args);
    expect(r.code, r.text).toBe(0);

    return r.stdout;
  }

  /** A tests commit carries its plant record; `body` stands for that file's text, and the default holds one plant line. */
  commit(step: Step, paths: string[], only = false, body: string | null = "Plant: holds: broke the check: red") {
    const bodyFile = join(this.dir, "body.md");
    put(bodyFile, body ?? "");

    return this.call("sh", [
      script,
      ...(only ? ["--commit-only"] : []),
      ...((step === "tests" || step === "fix") && body !== null ? ["--body-file", bodyFile] : []),
      step,
      "321",
      `T321 ${step}: fixture`,
      ...paths,
    ]);
  }

  changed(path: string, text = 'export const value = "changed";\n') {
    put(join(this.repo, path), text);
  }

  published(): string[][] {
    return existsSync(join(this.dir, "calls"))
      ? readFileSync(join(this.dir, "calls"), "utf8")
          .trim()
          .split("\n")
          .map((s) => JSON.parse(s))
          .filter((a: string[]) => a[0] === "publish")
      : [];
  }

  calls(): string[][] {
    return existsSync(join(this.dir, "calls"))
      ? readFileSync(join(this.dir, "calls"), "utf8")
          .trim()
          .split("\n")
          .map((s) => JSON.parse(s))
      : [];
  }

  /** The paths each run of the stub linter was given. */
  linted(): string[][] {
    return existsSync(join(this.dir, "lint-calls"))
      ? readFileSync(join(this.dir, "lint-calls"), "utf8")
          .trim()
          .split("\n")
          .map((s) => JSON.parse(s))
      : [];
  }
}

describe("T321 K4 named paths and format, today's tooling", () => {
  // scenario: a case-only rename, as a box agent leaves one on a Mac's disk (ticket 573): git keeps
  // the index's old name, so without care the commit still holds `src/old.ts`. Plants: skip the
  // old entry's removal; drop a tracked file whose name only looks alike.
  it("scenario: a case-only rename, with or without a text change, commits the new name and drops the old", () => {
    each(["same text", "new text"] as const, (kind) =>
      withRepo((r) => {
        const text = readFileSync(join(r.repo, "src/old.ts"), "utf8");
        rmSync(join(r.repo, "src/old.ts"));
        r.changed("src/Old.ts", kind === "same text" ? text : 'export const value = "moved";\n');
        const got = r.commit("tests", ["src/Old.ts"]);
        expect(got.code, got.text).toBe(0);
        const tree = r.git("ls-tree", "-r", "--name-only", "HEAD", "--", "src").trim().split("\n");
        expect(tree).toContain("src/Old.ts");
        expect(tree).not.toContain("src/old.ts");
        expect(tree).toContain("src/owned.ts");
        expect(r.git("diff", "--cached", "--name-only")).toBe("");
      }),
    );
  });

  // Plant: drop the staged-index refusal. Both routes must preserve the index and checkout.
  it("K4 refuses an occupied index with exit 4 before staging", () => {
    fc.assert(
      fc.property(word, (name) => {
        each([false, true], (only) =>
          withRepo((r) => {
            r.changed("src/foreign.ts", `export const value = "staged-${name}";\n`);
            r.git("add", "--", "src/foreign.ts");
            r.changed("src/owned.ts");
            const index = r.git("write-tree");
            const diff = r.git("diff");
            const got = r.commit("tests", ["src/owned.ts"], only);
            expect(got.code, got.text).toBe(4);
            expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
            expect(r.git("write-tree")).toBe(index);
            expect(r.git("diff")).toBe(diff);
          }),
        );
      }),
      { ...options, seed: 119120 },
    );
  });

  // Plant: accept folders or '.', silently include an unrelated edit, or let -A become an option.
  it("K4 refuses dot, -A and folders before staging anything", () => {
    fc.assert(
      fc.property(word, (name) => {
        each([".", "-A", "src", "./src/", `src/${name}/`], (path) =>
          withRepo((r) => {
            r.changed("src/owned.ts");
            r.changed("-A");
            r.changed(`src/${name}/other.ts`);
            const got = r.commit("tests", [path]);
            expect(got.code, got.text).not.toBe(0);
            expect(got.text).toMatch(/named|path|folder|directory/);
            expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
            expect(r.git("diff", "--cached", "--name-only")).toBe("");
          }),
        );
      }),
      options,
    );
  });

  // Plant: ask the file system whether a path is a folder. Review round 1, finding 8: with no
  // .box state, a deleted src/ is no folder on disk, so "src" committed every deletion under it.
  it("K4 refuses a folder git tracks even after its files are deleted, in both modes", () => {
    fc.assert(
      fc.property(fc.constantFrom("src", "./src"), fc.boolean(), (path, only) =>
        withRepo((r) => {
          rmSync(join(r.repo, "src"), { recursive: true });
          const got = r.commit("tests", [path], only);
          expect(got.code, got.text).not.toBe(0);
          expect(got.text).toMatch(/named|folder/);
          expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
          expect(r.git("diff", "--cached", "--name-only")).toBe("");
        }),
      ),
      { ...options, numRuns: 4 },
    );
  });

  // Plant: ask the file system whether a path is a folder, which follows a link. A skill's
  // `.claude/skills/<name>` is a link to its folder, and git keeps a link as one file (ticket 991).
  it("K4 commits a link to a folder as the one file git keeps, and still refuses the folder itself", () => {
    fc.assert(
      fc.property(fc.boolean(), (only) =>
        withRepo((r) => {
          mkdirSync(join(r.repo, ".claude/skills"), { recursive: true });
          symlinkSync("../../src", join(r.repo, ".claude/skills/one"));
          expect(r.commit("tests", ["src"], only).code).not.toBe(0);
          const got = r.commit("tests", [".claude/skills/one"], only);
          expect(got.code, got.text).toBe(0);
          expect(r.git("show", "--name-only", "--format=", "HEAD").trim()).toBe(".claude/skills/one");
          expect(r.git("ls-tree", "HEAD", ".claude/skills/one")).toMatch(/^120000 /);
        }),
      ),
      { ...options, numRuns: 2 },
    );
  });

  // Plant: check the working file instead of the staged bytes, or skip staged formatting.
  it("K4 refuses unformatted staged content and accepts formatted content", () => {
    fc.assert(
      fc.property(word, (name) => {
        each([false, true], (formatted) =>
          withRepo((r) => {
            r.changed(
              "src/owned.ts",
              formatted ? `export const value = "${name}";\n` : `export   const value={name:'${name}',other: 1}\n`,
            );
            const got = r.commit("tests", ["src/owned.ts"]);
            expect(got.code, got.text).toBe(formatted ? 0 : 1);

            if (!formatted) {
              expect(got.text).toMatch(/not_formatted|format/);
              expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
            }
          }),
        );
      }),
      options,
    );
  });

  // scenario: package-manager startup is unavailable; the installed formatter still works.
  it("scenario: staged formatting uses the installed formatter in a folder without a package", () => {
    withRepo((r) => {
      writeFileSync(
        join(r.dir, "bin/pnpm"),
        `#!${process.execPath}\nconsole.error("fixture refuses pnpm exec startup"); process.exit(97);\n`,
        { mode: 0o755 },
      );
      const unavailable = r.call("pnpm", ["exec", "oxfmt", "--version"]);
      expect(unavailable.code, unavailable.text).toBe(97);

      r.changed(".oxfmtrc.json", '{"useTabs":true,"printWidth":100,"ignorePatterns":["field/**"]}\n');
      const source = 'export const value = () => {\n\treturn "changed";\n};\n';
      r.changed("src/owned.ts", source);
      r.changed("field/one.json", '{"value":1}');
      const got = r.commit("tests", ["src/owned.ts", "field/one.json"], true);
      expect(got.code, got.text).toBe(0);
      expect(r.git("show", "HEAD:src/owned.ts")).toBe(source);
      expect(r.git("show", "HEAD:field/one.json")).toBe('{"value":1}');
      expect(r.published()).toEqual([]);
    });
  });

  // scenario: missing tools and failed starts must not be reported as bad staged formatting.
  it("scenario: formatter startup failures commit nothing and keep diagnostics free of tool output", () => {
    each(["missing", "not-executable", "failed"] as const, (kind) =>
      withRepo((r) => {
        const formatter = join(r.repo, "node_modules/.bin/oxfmt");
        rmSync(formatter);

        if (kind !== "missing") {
          writeFileSync(formatter, "#!/bin/sh\necho private-staged-text >&2\nexit 23\n", {
            mode: kind === "failed" ? 0o755 : 0o644,
          });
        }

        r.changed("src/owned.ts");
        const got = r.commit("tests", ["src/owned.ts"]);
        expect(got.code, got.text).toBe(2);
        expect(got.text).toContain("formatter_failed:");
        expect(got.text).not.toContain("not_formatted:");
        expect(got.text).not.toContain("private-staged-text");
        expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
        expect(r.git("diff", "--cached", "--name-only")).toBe("");
        expect(r.published()).toEqual([]);
      }),
    );
  });

  // Plant: run oxfmt against the working file, ignoring the bytes git add actually staged.
  it("K4 a formatted working file cannot hide unformatted staged bytes", () => {
    fc.assert(
      fc.property(word, (name) => {
        each([false, true], (only) =>
          withRepo((r) => {
            const filter = join(r.dir, "unformat");
            writeFileSync(
              filter,
              `#!${process.execPath}\nprocess.stdout.write(${JSON.stringify(`export   const value={name:'${name}'}\n`)});\n`,
              { mode: 0o755 },
            );
            r.git("config", "filter.fixture.clean", filter);
            r.git("config", "filter.fixture.required", "true");
            put(join(r.repo, ".gitattributes"), "src/owned.ts filter=fixture\n");
            r.changed("src/owned.ts", `export const value = "${name}";\n`);
            const got = r.commit("tests", ["src/owned.ts"], only);
            expect(got.code, got.text).not.toBe(0);
            expect(got.text).toMatch(/not_formatted|format/);
            expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
          }),
        );
      }),
      options,
    );
  });
});

describe("1271 a tests commit carries its plant record in the body, today's tooling", () => {
  // Plants: drop the refusal; accept any text with no plant line; leave the body out of the commit;
  // refuse a tests commit that has a plant line; refuse a box's commit; refuse another step's commit.
  it("a tests commit with no plant line is refused with its fix named, and one with a plant line holds the body", () => {
    fc.assert(
      fc.property(word, word, (law, broke) => {
        each(["tests", "build", "lead"] as const, (step) => {
          withRepo((r) => {
            r.changed("src/owned.ts");
            const bare = r.commit(step, ["src/owned.ts"], true, `${law} was run and ${broke} was seen\nreach: ${law}`);

            if (step === "tests") {
              // A refusal names what to add, and commits nothing.
              expect(bare.code, bare.text).toBe(7);
              expect(bare.text).toContain("Plant:");
              expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);

              return;
            }

            // Other steps' commits take no body and no plant line.
            expect(bare.code, bare.text).toBe(0);
          });
        });

        withRepo((r) => {
          r.changed("src/owned.ts");
          const plant = `Plant: ${law}: ${broke}: red`;
          const done = r.commit("tests", ["src/owned.ts"], true, `${plant}\n\nreach table here`);

          expect(done.code, done.text).toBe(0);
          expect(r.git("log", "-1", "--format=%B")).toContain(plant);
        });
      }),
      options,
    );
  });

  // Plants: exempt a fix commit with a test file; refuse a fix commit with only product files.
  it("a fix commit that names a test file needs the plant line, as a tests commit does", () => {
    fc.assert(
      fc.property(
        word,
        word,
        fc.constantFrom("a.test.ts", "a.test-support.ts", "a.types.test.ts"),
        (law, broke, name) => {
          const file = `src/${name}`;
          withRepo((r) => {
            r.changed(file);
            r.changed("src/owned.ts");
            const bare = r.commit("fix", [file, "src/owned.ts"], true, `${law} was run`);

            expect(bare.code, bare.text).toBe(7);
            expect(bare.text).toContain("Plant:");
            expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);

            const plant = `Plant: ${law}: ${broke}: red`;
            const done = r.commit("fix", [file, "src/owned.ts"], true, plant);

            expect(done.code, done.text).toBe(0);
            expect(r.git("log", "-1", "--format=%B")).toContain(plant);
          });
        },
      ),
      options,
    );
  });

  it("a fix commit that names only product files needs no plant line", () => {
    withRepo((r) => {
      r.changed("src/owned.ts");
      const done = r.commit("fix", ["src/owned.ts"], true, null);

      expect(done.code, done.text).toBe(0);
    });
  });
});

describe("T134 a commit leaves the laptop the moment it is made (0134), today's tooling", () => {
  // Plants: publish on --commit-only; pass when the publish fails.
  it("scenario: a commit is published on its own branch; --commit-only is not", () => {
    // scenario: the two routes of one commit, plain and commit-only, on the same tree.
    each([false, true], (only) =>
      withRepo((r) => {
        r.changed("src/owned.ts");
        const got = r.commit("tests", ["src/owned.ts"], only);
        expect(got.code, got.text).toBe(0);
        expect(r.published()).toEqual(only ? [] : [["publish", "fabrikalfa/one"]]);
      }),
    );
  });

  it("scenario: a publish that fails exits 6 and says so, with the commit made", () => {
    // scenario: the bot's push is refused; the commit step must fail, never pass quietly.
    withRepo((r) => {
      r.env.T134_PUBLISH = "fail";
      r.changed("src/owned.ts");
      const got = r.commit("tests", ["src/owned.ts"]);
      expect(got.code, got.text).toBe(6);
      expect(got.text).toContain("committed, but not pushed (0134)");
      expect(got.text).toContain("publish.ts fabrikalfa/one");
      expect(r.git("rev-list", "--count", `${r.base}..HEAD`).trim()).toBe("1");
    });
  });
});

describe("T1610 a fix round's commit (0177): one agent writes the law and the fix", () => {
  const fixture = ".agents/skills/lead/scripts/fixture.test.ts";

  // F1. One fix commit holds the kinds of path a fix round may take: exam paths and a product path.
  // Plants: keep build's exit 3 refusal for fix; skip the push.
  it("F1 scenario: one fix commit holds an exam path, a product path and another exam path, and is pushed", () => {
    withRepo((r) => {
      const unlisted = ".oxlintrc.json";
      r.changed(fixture);
      r.changed("src/owned.ts");
      r.changed(unlisted, "[]\n");
      const paths = [fixture, "src/owned.ts", unlisted];
      const got = r.commit("fix", paths);

      expect(got.code, got.text).toBe(0);
      expect(r.git("rev-list", "--count", `${r.base}..HEAD`).trim()).toBe("1");
      expect(r.git("show", "--format=", "--name-only", "HEAD").trim().split("\n").sort()).toEqual([...paths].sort());
      expect(r.published()).toEqual([["publish", "fabrikalfa/one"]]);
    });
  });

  // F4. Build keeps its exit 3 on an exam path.
  // Plant: drop build's exam refusal.
  it("F4 scenario: build still refuses an exam path with exit 3", () => {
    withRepo((r) => {
      r.changed(fixture);
      const got = r.commit("build", [fixture]);

      expect(got.code, got.text).toBe(3);
      expect(got.text).toContain("a build may not commit exam paths");
      expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
    });
  });

  // F4. Any step name outside the five exits 2 and commits nothing. Plant: let any step name through.
  it("F4 an unknown step exits 2 and commits nothing", () => {
    const valid = new Set(["tests", "build", "mutation", "lead", "fix"]);

    fc.assert(
      fc.property(
        fc.oneof(word, fc.stringMatching(/^[A-Z][a-zA-Z]{0,8}$/)).filter((step) => !valid.has(step)),
        (step) =>
          withRepo((r) => {
            r.changed("src/owned.ts");
            const got = r.call("sh", [script, step, "321", "T321 fix: fixture", "src/owned.ts"]);

            expect(got.code, got.text).toBe(2);
            expect(got.text).toContain("unknown step");
            expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
            expect(r.published()).toEqual([]);
          }),
      ),
      {
        ...options,
        seed: 119120,
        // numRuns covers every pinned example, or fast-check drops the ones past it.
        numRuns: 8,
        examples: [["fixes"], ["Fix"], ["review"], [""]],
      },
    );
  });

  // F5. A fix commit is pushed, and a refused push is exit 6 with the commit made. --commit-only pushes
  // nothing. Plants: pass when the push fails; push on --commit-only.
  it("F5 scenario: a fix commit whose push fails exits 6 with the commit made", () => {
    withRepo((r) => {
      r.env.T134_PUBLISH = "fail";
      r.changed("src/owned.ts");
      const got = r.commit("fix", ["src/owned.ts"]);

      expect(got.code, got.text).toBe(6);
      expect(got.text).toContain("committed, but not pushed (0134)");
      expect(got.text).toContain("publish.ts fabrikalfa/one");
      expect(r.git("rev-list", "--count", `${r.base}..HEAD`).trim()).toBe("1");
    });
  });

  it("F5 scenario: --commit-only makes the fix commit and pushes nothing", () => {
    withRepo((r) => {
      r.env.T134_PUBLISH = "fail";
      r.changed("src/owned.ts");
      const got = r.commit("fix", ["src/owned.ts"], true);

      expect(got.code, got.text).toBe(0);
      expect(r.git("rev-list", "--count", `${r.base}..HEAD`).trim()).toBe("1");
      expect(r.published()).toEqual([]);
    });
  });
});

describe("a step commit ends a merge of main (2026-11-22, pull request 1942), today's tooling", () => {
  // Plants: refuse any staged index during a merge, as before; take every staged path the merge left,
  // a hand-staged stray and an unresolved conflict too; read the merged files for owner or format.
  /** A merge of a branch from main, stopped before its commit, as `git merge --no-commit` leaves it. */
  const merge = (r: Repo, name: string, conflict: boolean) => {
    const self = r.git("rev-parse", "--abbrev-ref", "HEAD").trim();

    if (conflict) {
      r.changed("src/owned.ts", `export const value = "branch-${name}";\n`);
      r.git("commit", "-q", "-am", "branch side");
    }

    r.git("checkout", "-q", "-b", "main-side", r.base);
    // Not formatted, and owned by no row: the merge brought them, so the step answers for neither.
    r.changed("src/foreign.ts", `export  const value="main-${name}";\n`);
    r.changed("src/new-main.ts", `export  const added="main-${name}";\n`);
    r.git("rm", "-q", "src/old.ts");

    if (conflict) {
      r.changed("src/owned.ts", `export const value = "main-${name}";\n`);
    }

    r.git("add", "--all");
    r.git("commit", "-q", "-m", "main side");
    const tip = r.git("rev-parse", "HEAD").trim();
    r.git("checkout", "-q", self);
    const merged = r.call("/usr/bin/git", ["merge", "--no-commit", "--no-ff", "main-side"]);
    expect(merged.code, merged.text).toBe(conflict ? 1 : 0);

    return tip;
  };

  const merging = (r: Repo) => r.call("/usr/bin/git", ["rev-parse", "-q", "--verify", "MERGE_HEAD"]).code === 0;

  it("scenario: a merge's staged files from main commit with the step's own path, as a two-parent commit", () => {
    fc.assert(
      fc.property(word, (name) => {
        each([false, true], (only) =>
          withRepo((r) => {
            const tip = merge(r, name, false);
            const head = r.git("rev-parse", "HEAD").trim();
            r.changed("src/owned.ts", `export const value = "own-${name}";\n`);

            const got = r.commit("tests", ["src/owned.ts"], only);

            expect(got.code, got.text).toBe(0);
            expect(r.git("rev-list", "--parents", "-n", "1", "HEAD").trim().split(" ")).toEqual([
              r.git("rev-parse", "HEAD").trim(),
              head,
              tip,
            ]);
            expect(merging(r)).toBe(false);
            expect(r.git("status", "--porcelain")).toBe("");
            expect(r.git("show", "HEAD:src/owned.ts")).toBe(`export const value = "own-${name}";\n`);
            expect(r.git("show", "HEAD:src/foreign.ts")).toBe(`export  const value="main-${name}";\n`);
            expect(r.git("ls-tree", "--name-only", "HEAD", "src/old.ts")).toBe("");
          }),
        );
      }),
      options,
    );
  });

  it("scenario: a resolved conflict the step names commits, and one it leaves unnamed refuses with exit 4", () => {
    fc.assert(
      fc.property(word, (name) => {
        each([false, true], (only) =>
          withRepo((r) => {
            merge(r, name, true);
            r.changed("src/owned.ts", `export const value = "resolved-${name}";\n`);
            r.changed("src/owned.tsx", `export const value = "other-${name}";\n`);

            const unnamed = r.commit("tests", ["src/owned.tsx"], only);

            expect(unnamed.code, unnamed.text).toBe(4);
            expect(merging(r)).toBe(true);
            expect(r.git("rev-list", "--count", `${r.base}..HEAD`).trim()).toBe("1");

            const named = r.commit("tests", ["src/owned.ts", "src/owned.tsx"], only);

            expect(named.code, named.text).toBe(0);
            expect(merging(r)).toBe(false);
            expect(r.git("rev-list", "--parents", "-n", "1", "HEAD").trim().split(" ")).toHaveLength(3);
            expect(r.git("show", "HEAD:src/owned.ts")).toBe(`export const value = "resolved-${name}";\n`);
            expect(r.git("show", "HEAD:src/owned.tsx")).toBe(`export const value = "other-${name}";\n`);
          }),
        );
      }),
      options,
    );
  });

  it("scenario: a staged path the merge did not bring, or changed after it, still refuses with exit 4", () => {
    fc.assert(
      fc.property(word, fc.constantFrom("a stray file", "a merged file edited again"), (name, stray) => {
        each([false, true], (only) =>
          withRepo((r) => {
            merge(r, name, false);

            if (stray === "a stray file") {
              r.changed("src/owned.tsx", `export const value = "stray-${name}";\n`);
              r.git("add", "--", "src/owned.tsx");
            } else {
              r.changed("src/foreign.ts", `export const value = "edited-${name}";\n`);
              r.git("add", "--", "src/foreign.ts");
            }

            r.changed("src/owned.ts", `export const value = "own-${name}";\n`);
            const index = r.git("write-tree");
            const got = r.commit("tests", ["src/owned.ts"], only);

            expect(got.code, got.text).toBe(4);
            expect(merging(r)).toBe(true);
            expect(r.git("write-tree")).toBe(index);
            expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
          }),
        );
      }),
      options,
    );
  });
});

describe("a commit lints the files it commits, as CI does, today's tooling", () => {
  // Plant: drop the lint step. The repo's own linter runs here, with the repo's own config, so a fabrika rule's finding is the real one.
  it("scenario: the repo's linter refuses a committed file with a finding and prints it; a clean file commits, and a dirty file left out of the commit is not read", () => {
    for (const [path, text, code] of [
      ["src/owned.ts", "debugger;\n", 9],
      ["src/owned.ts", 'export const value = "after";\n', 0],
    ] satisfies Array<[string, string, number]>) {
      withRepo((r) => {
        delete r.env.STEPCOMMIT_LINTER;
        symlinkSync(join(root, "oxlint-plugins"), join(r.repo, "oxlint-plugins"));
        r.changed("src/foreign.ts", "debugger;\n");
        r.changed(path, text);
        const got = r.commit("build", [path], true);
        expect(got.code, got.text).toBe(code);

        if (code === 9) {
          expect(got.text).toContain("no-debugger");
          expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
          expect(r.git("diff", "--cached", "--name-only").trim()).toBe("");
        }
      });
    }
  });

  // Plan A3 (.kalfa/quests/no-leakgrep-PLAN.md, Amendment 2): lint.ts holds the text pass, so every committed text file
  // goes to it, Markdown, JSON and YAML too. Plants: pass the stub every staged path (a deleted one too), or the whole
  // repo, or only JS and TS (the code at 4adfe0d), or skip the check for a step.
  it("scenario: the linter reads every committed file still in the tree and nothing else, for every step, and a finding commits nothing", () => {
    for (const step of ["tests", "build", "lead"] satisfies Step[]) {
      withRepo((r) => {
        r.changed("src/owned.ts");
        r.changed("src/notes.md", "notes\n");
        r.changed("src/data.json", '{ "a": 1 }\n');
        r.changed("src/conf.yaml", "a: 1\n");
        rmSync(join(r.repo, "src/old.ts"));

        const got = r.commit(
          step,
          ["src/owned.ts", "src/notes.md", "src/data.json", "src/conf.yaml", "src/old.ts"],
          true,
        );

        expect(got.code, got.text).toBe(0);
        expect(r.linted().map((paths) => paths.toSorted())).toEqual([
          ["src/conf.yaml", "src/data.json", "src/notes.md", "src/owned.ts"],
        ]);
      });
    }

    withRepo((r) => {
      r.env.T_LINT = "fail";
      r.changed("src/owned.ts");
      const got = r.commit("build", ["src/owned.ts"], true);
      expect(got.code, got.text).toBe(9);
      expect(got.text).toContain("fixture finding");
      expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
      expect(r.git("diff", "--cached", "--name-only").trim()).toBe("");
    });
  });
});

describe("a deleted path named on the command line commits, staged already or not, today's tooling", () => {
  // Plant: refuse every staged change before looking at the names, or add the named path a second time.
  it("scenario: a deletion commits whether it was staged by git rm first or left for the script to stage, alone or with another path", () => {
    for (const staged of [false, true]) {
      for (const also of [false, true]) {
        withRepo((r) => {
          if (staged) {
            r.git("rm", "-q", "src/old.ts");
          } else {
            rmSync(join(r.repo, "src/old.ts"));
          }

          if (also) {
            r.changed("src/owned.ts");
          }

          const got = r.commit("build", also ? ["src/old.ts", "src/owned.ts"] : ["src/old.ts"], true);
          expect(got.code, `${staged} ${also}: ${got.text}`).toBe(0);
          expect(r.git("show", "--name-status", "--format=", "HEAD").trim().split("\n").sort()).toEqual(
            [...(also ? ["M\tsrc/owned.ts"] : []), "D\tsrc/old.ts"].sort(),
          );
          expect(r.git("status", "--porcelain").trim()).toBe("");
        });
      }
    }
  });

  // Plant: count a named path as already deleted whenever it is staged deleted, even when the file is on disk again.
  it("scenario: a named path staged as deleted that exists on disk commits its current content, not a deletion", () => {
    for (const staging of ["rm then recreate", "rm --cached"] as const) {
      withRepo((r) => {
        if (staging === "rm then recreate") {
          r.git("rm", "-q", "src/old.ts");
          r.changed("src/old.ts", 'export const value = "again";\n');
        } else {
          r.git("rm", "-q", "--cached", "src/old.ts");
          r.changed("src/old.ts", 'export const value = "again";\n');
        }

        const got = r.commit("build", ["src/old.ts"], true);
        expect(got.code, `${staging}: ${got.text}`).toBe(0);
        expect(existsSync(join(r.repo, "src/old.ts"))).toBe(true);
        expect(r.git("ls-tree", "--name-only", "HEAD", "src/old.ts").trim()).toBe("src/old.ts");
        expect(r.git("show", "HEAD:src/old.ts")).toBe('export const value = "again";\n');
        expect(r.git("status", "--porcelain").trim()).toBe("");
      });
    }
  });

  // Plant: let any staged deletion through.
  it("scenario: a staged deletion the commit does not name still refuses with exit 4, and nothing is committed", () => {
    withRepo((r) => {
      r.git("rm", "-q", "src/old.ts");
      r.changed("src/owned.ts");
      const got = r.commit("build", ["src/owned.ts"], true);
      expect(got.code, got.text).toBe(4);
      expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
    });
  });
});

describe("a slice PR opens with a lead commit, today's tooling", () => {
  const empty = (r: Repo, step: Step, flags: string[], ...paths: string[]) =>
    r.call("sh", [script, ...flags, step, "321", "T321 lead: open the slice", ...paths]);

  const survivor = "Survivor: src/owned.ts:1 a help line only -- rg: rg -n help src tests => no test reads the string";

  // Each opens as a Survivor: line and answers nothing: no line and no reason, one bare word of evidence, then words of evidence that name
  // no plant:, rg: or law: (ticket 1309), and each proof marker without its result or its id.
  const malformed = [
    "Survivor: foo.ts",
    "Survivor: src/owned.ts:1 a help line only -- unreachable",
    "Survivor: src/owned.ts:1 a help line only -- no law reads the string, grep of the tests finds none",
    "Survivor: src/owned.ts:1 a help line only -- plant: sed -i s/a/b/ src/owned.ts",
    "Survivor: src/owned.ts:1 a help line only -- rg: rg -n help =>",
    "Survivor: src/owned.ts:1 a help line only -- law: none",
    // A withdrawal with no reason, and one with no place.
    "Survivor-withdrawn: src/owned.ts:1",
    "Survivor-withdrawn: the code moved",
  ];

  /** An empty commit that carries `body`, as a build or fix step makes one for its Survivor: lines. */
  const carry = (r: Repo, step: Step, body: string, flags: string[] = []) => {
    const bodyFile = join(r.dir, "carry.md");
    put(bodyFile, body);

    return r.call("sh", [script, ...flags, "--empty", "--body-file", bodyFile, step, "321", `T321 ${step}: answers`]);
  };

  // Plants: let --empty commit nothing (no --allow-empty), push with --commit-only, skip the push without it, or make more than one commit.
  it("--empty makes one commit with no files; with --commit-only it pushes nothing, without it it publishes", () => {
    each([true, false], (only) =>
      withRepo((r) => {
        const got = empty(r, "lead", [...(only ? ["--commit-only"] : []), "--empty"]);
        expect(got.code, got.text).toBe(0);
        expect(r.git("rev-list", "--count", `${r.base}..HEAD`).trim()).toBe("1");
        expect(r.git("diff", "--name-only", `${r.base}..HEAD`).trim()).toBe("");
        expect(r.git("log", "-1", "--format=%s").trim()).toBe("T321 lead: open the slice");
        expect(r.published()).toHaveLength(only ? 0 : 1);
      }),
    );
  });

  // Plants: allow --empty for another step (mutation), allow it with named files
  it("--empty is refused for mutation and with named files; nothing is committed", () => {
    withRepo((r) => {
      r.changed("src/owned.ts");

      const cases: Array<[Step, string[], string[], string]> = [
        ["build", ["--commit-only", "--empty"], ["src/owned.ts"], "no files"],
        ["lead", ["--commit-only", "--empty"], ["src/owned.ts"], "no files"],
      ];

      for (const [step, flags, paths, said] of cases) {
        const got = empty(r, step, flags, ...paths);
        expect(got.code, got.text).toBe(2);
        expect(got.text).toContain(said);
        expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
      }

      for (const step of ["mutation"] satisfies Step[]) {
        const got = carry(r, step, survivor, ["--commit-only"]);
        expect(got.code, got.text).toBe(2);
        expect(got.text).toContain("Survivor: lines");
        expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
      }
    });
  });

  // Plant: let a lead commit with no files and no --empty through as an empty commit.
  it("a commit that names no files still needs --empty", () => {
    withRepo((r) => {
      const got = empty(r, "lead", ["--commit-only"]);
      expect(got.code, got.text).toBe(2);
      expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
    });
  });

  // Plants: refuse --empty for tests, build or fix, commit nothing (no --allow-empty), ask a tests
  // commit of Survivor: lines for its plant record, skip the push, or leave the lines out of the body.
  it("an empty tests, build or fix commit carries its Survivor: lines, and pushes unless --commit-only", () => {
    each(
      [
        ["tests", false],
        ["tests", true],
        ["build", false],
        ["build", true],
        ["fix", false],
        ["fix", true],
      ] satisfies Array<[Step, boolean]>,
      ([step, only]) =>
        withRepo((r) => {
          // One line of each proof: a plant run with its result, a search with what it found, a law's id.
          const lines = [
            survivor,
            "",
            "Survivor: src/owned.ts:2 a help line only -- plant: sed -i s/help/x/ src/owned.ts; vitest run owned.test.ts => 3 passed, still green",
            "Survivor: src/owned.ts:* thin glue -- law: H12 (owned.test.ts) already fails with it planted",
            "Survivor-withdrawn: src/owned.ts:9 the code moved, the line is another now",
          ].join("\n");

          const got = carry(r, step, lines, only ? ["--commit-only"] : []);
          expect(got.code, got.text).toBe(0);
          expect(r.git("rev-list", "--count", `${r.base}..HEAD`).trim()).toBe("1");
          expect(r.git("diff", "--name-only", `${r.base}..HEAD`).trim()).toBe("");
          expect(r.git("log", "-1", "--format=%B").trim()).toContain(lines);
          expect(r.published()).toHaveLength(only ? 0 : 1);
        }),
    );
  });

  // Plants: allow an empty body, allow a line that is no Survivor: line, check only that a line opens with `Survivor:`, or leave the bad line out of the refusal.
  it("an empty tests, build or fix commit with no Survivor: line, or with anything else in the body, is refused; nothing is committed", () => {
    each(["tests", "build", "fix"] satisfies Step[], (step) =>
      withRepo((r) => {
        // An empty or blank body is stopped before the answers are read, so those cost nothing. Every other body is read by one node
        // process, the cost of this law. The step does not change how a line is read, only whether --empty is allowed (the none case
        // below), so the build step reads every form, and the tests and fix steps read a body with no Survivor: line, one with extra
        // text after an answer and one bare-word line: another body would be read by the same pattern and refused alike.
        const stopped = ["", "\n  \n"];
        const noLine = "Plant: holds: broke it: red";

        const read = [
          `${survivor}\nreworded a help line`,
          `note\n${survivor}`,
          `${survivor}\n${malformed[0]}`,
          ...malformed.slice(1),
        ];

        const bodies = [
          ...stopped,
          noLine,
          ...(step === "build" ? read : [...read.slice(0, 1), ...malformed.slice(1, 2)]),
        ];

        for (const body of bodies) {
          const got = carry(r, step, body, ["--commit-only"]);
          expect(got.code, got.text).toBe(2);
          expect(got.text).toContain("Survivor: lines and nothing else");

          for (const line of malformed) {
            if (body.includes(line)) {
              expect(got.text).toContain(line);
            }
          }

          expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
        }

        const none = r.call("sh", [script, "--commit-only", "--empty", step, "321", "T321 answers"]);
        expect(none.code, none.text).toBe(2);
        expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
      }),
    );
  });
});
