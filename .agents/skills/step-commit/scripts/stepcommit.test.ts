import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

// Today's tooling. Git and oxfmt are real. Signing is recorded by a local stub: K1's real-key
// properties test the signatures; K4 tests which changes may reach a commit at all.
const root = resolve(import.meta.dirname, "../../../..");

const script = join(import.meta.dirname, "stepcommit.ts");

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

type Owner = "tests" | "build" | "lead" | "mutation";

/** A step to commit as. A plan row's owner stays an Owner: a fix round (0177) is no row's owner. */
type Step = Owner | "fix";

/** gh's answer to stepcommit's open-PR query. */
const open = <A>(nodes: A[], totalCount = nodes.length) => ({
  data: { repository: { pullRequests: { totalCount, nodes } } },
});

const sha = (value: number) => value.toString(16).padStart(40, "0");

type ComparePage = {
  ahead_by: number;
  total_commits: number;
  base_commit: { sha: string };
  commits: Array<{ sha: string }>;
};

const comparePages = (oids: string[], base: string): ComparePage[] =>
  Array.from({ length: Math.ceil(oids.length / 100) }, (_, page) => ({
    ahead_by: oids.length,
    total_commits: oids.length,
    base_commit: { sha: base },
    commits: oids.slice(page * 100, (page + 1) * 100).map((oid) => ({ sha: oid })),
  }));

const truncatedPr = (branch: string, base: string, oids: string[]) =>
  open([
    {
      number: 609,
      headRefName: branch,
      baseRefOid: base,
      headRefOid: oids[oids.length - 1],
      commits: { totalCount: oids.length, nodes: oids.slice(0, 100).map((oid) => ({ commit: { oid } })) },
    },
  ]);

const put = (path: string, value: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, value);
};

const withRepo = (owners: Array<[string, string]>, f: (r: Repo) => void) => {
  const r = new Repo(owners);

  try {
    f(r);
  } finally {
    rmSync(r.dir, { recursive: true, force: true });
  }
};

class Repo {
  readonly dir = mkdtempSync(join(tmpdir(), "sc321-"));
  readonly boxes = join(this.dir, "boxes");
  readonly repo = join(this.boxes, "one");
  readonly env: NodeJS.ProcessEnv;
  readonly base: string;

  constructor(owners: Array<[string, string]>) {
    const bin = join(this.dir, "bin");
    mkdirSync(this.repo, { recursive: true });
    mkdirSync(bin);
    this.env = {
      HOME: this.dir,
      PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`,
      TMPDIR: this.dir,
      MAIN: this.repo,
      BOXES: this.boxes,
      FABRIKA_COAUTHOR: "Person <person@example.test>",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "fixture",
      GIT_AUTHOR_EMAIL: "fixture@example.test",
      GIT_COMMITTER_NAME: "fixture",
      GIT_COMMITTER_EMAIL: "fixture@example.test",
      T321_CALLS: join(this.dir, "calls"),
      T321_OXFMT: join(root, "node_modules/.bin/oxfmt"),
      T390_PRS: join(this.dir, "prs.json"),
      T390_COMPARE: join(this.dir, "compare.json"),
    };

    const stub = String.raw`
const fs=require("node:fs"),cp=require("node:child_process");
const args=process.argv.slice(2);
fs.appendFileSync(process.env.T321_CALLS,JSON.stringify(args)+"\n");
if(args[0]==="commits"&&args[1]==="sign") process.exit(0);
// The typecheck a package runs for CI (--dir <package> run typecheck ...): T_TYPECHECK=fail answers with one error.
if(args.includes("typecheck")) { if(process.env.T_TYPECHECK==="fail"){console.error("src/owned.ts(1,7): error TS2322: fixture type error");process.exit(2);} process.exit(0); }
if(args[0]==="exec"&&args[1]==="oxfmt") {
 const r=cp.spawnSync(process.env.T321_OXFMT,args.slice(2),{encoding:"utf8"});
 process.stdout.write(r.stdout||""); process.stderr.write(r.stderr||""); process.exit(r.status??2);
}
console.error("fixture refuses package or network command"); process.exit(97);
`;

    writeFileSync(join(bin, "pnpm"), `#!${process.execPath}\n${stub}`, { mode: 0o755 });

    // gh answers the open-PR query from T390_PRS, a JSON file (no file: no open PRs; "fail": exit 1).
    const gh = String.raw`
const fs=require("node:fs");
const args=process.argv.slice(2);
fs.appendFileSync(process.env.T321_CALLS,JSON.stringify(["gh",...args])+"\n");
if(args.includes("--paginate")) {
 const compared=fs.existsSync(process.env.T390_COMPARE)?fs.readFileSync(process.env.T390_COMPARE,"utf8"):"fail";
 if(compared.trim()==="fail"){console.error("gh: compare unavailable");process.exit(1);}
 process.stdout.write(compared);process.exit(0);
}
if(args[0]==="issue"&&args[1]==="view"){
 // T_ISSUES: "N:STATE" pairs, STATE OPEN, CLOSED or PR (a pull request answers issue view too); "fail" is a GitHub that cannot be read.
 const issues=process.env.T_ISSUES??"";
 if(issues==="fail"){console.error("gh: offline");process.exit(1);}
 const hit=issues.split(" ").map(x=>x.split(":")).find(([n])=>n===args[2]);
 if(!hit){console.error("GraphQL: Could not resolve to an issue or pull request with the number of "+args[2]+". (repository.issue)");process.exit(1);}
 process.stdout.write(JSON.stringify({state:hit[1]==="PR"?"MERGED":hit[1],url:"https://github.com/o/r/"+(hit[1]==="PR"?"pull":"issues")+"/"+hit[0]}));process.exit(0);
}
const f=process.env.T390_PRS;
const prs=f&&fs.existsSync(f)?fs.readFileSync(f,"utf8"):JSON.stringify({data:{repository:{pullRequests:{totalCount:0,nodes:[]}}}});
if(prs.trim()==="fail"){console.error("gh: offline");process.exit(1);}
let answer;
try{answer=JSON.parse(prs);}catch{process.stdout.write(prs);process.exit(0);}
if(Array.isArray(answer)) {
 const calls=fs.readFileSync(process.env.T321_CALLS,"utf8").trim().split("\n").map(line=>JSON.parse(line));
 const used=calls.filter(call=>call[0]==="gh"&&call[1]==="api"&&call[2]==="graphql").length;
 answer=answer[used-1];
}
process.stdout.write(JSON.stringify(answer));
`;

    writeFileSync(join(bin, "gh"), `#!${process.execPath}\n${gh}`, { mode: 0o755 });

    // The publisher (0134) records its arguments, and fails when T134_PUBLISH says "fail".
    const publish = String.raw`
const fs=require("node:fs");
fs.appendFileSync(process.env.T321_CALLS,JSON.stringify(["publish",...process.argv.slice(2)])+"\n");
if(process.env.T134_PUBLISH==="fail"){console.log("publish: refused: push rejected");process.exit(1);}
console.log("publish: pushed");
`;

    writeFileSync(join(bin, "publish"), `#!${process.execPath}\n${publish}`, { mode: 0o755 });
    this.env.STEPCOMMIT_PUBLISHER = join(bin, "publish");

    // The tracker's list, as the app prints it: one line for each open ticket in T_TICKETS (default: 321 and 999); "fail" is a tracker that cannot be read.
    const tickets = String.raw`
const fs=require("node:fs");
fs.appendFileSync(process.env.T321_CALLS,JSON.stringify(["tickets",...process.argv.slice(2)])+"\n");
const open=process.env.T_TICKETS??"321 999";
if(open==="fail"){console.error("ERROR tracker offline");process.exit(1);}
console.log("[00:00:00.000] INFO (#5): agent_session { agent: 'lead' }");
for(const n of open.split(" ").filter(Boolean)) console.log("[00:00:00.000] INFO (#2): #"+n+" open c0 a ticket");
console.log("[00:00:00.000] INFO (#2): #7 closed c0 a closed ticket");
`;

    writeFileSync(join(bin, "tickets"), `#!${process.execPath}\n${tickets}`, { mode: 0o755 });
    this.env.STEPCOMMIT_TICKETS = join(bin, "tickets");

    // The linter stands as a stub, as the signer does: it records the paths it was given in its own file, and T_LINT=fail makes it print one finding and exit 1.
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
    const body = `# Today's tooling\n\n\`\`\`text\ncommit -> fetch\n\`\`\`\n\n## Files\n| File | Owner step |\n| --- | --- |\n${owners.map(([path, owner]) => `| ${path} | ${owner} |`).join("\n")}\n\n## Laws\n| Law | Generator | Plant |\n| --- | --- | --- |\n| holds | fc.record: paths | break |\n\n## Size\n1 agent hour. Confidence: 90%.\n\n## What it records\nCommits.\n\n## What it cannot tell us\nNo live run.\n\n## Open questions\nNone.\n`;
    const hash = createHash("sha256").update(body).digest("hex");
    const plan = join(this.dir, "plan.md");
    put(
      plan,
      `Approved by the lead agent, builds the decided note; body ${hash.slice(0, 12)}\nPlancheck-Version: 2\n${body}`,
    );
    put(
      join(this.boxes, "state/one.box"),
      `ticket: 321\nbranch: fabrikalfa/one\nbase: ${this.base}\nplan: ${plan}\nplan-sha256: ${hash}\n`,
    );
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

    return this.call("node", [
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

  signs(): string[][] {
    return existsSync(join(this.dir, "calls"))
      ? readFileSync(join(this.dir, "calls"), "utf8")
          .trim()
          .split("\n")
          .map((s) => JSON.parse(s))
          .filter((a: string[]) => a[0] === "commits")
      : [];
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

  compareCalls(): string[][] {
    return this.calls().filter((call) => call[0] === "gh" && call.includes("--paginate"));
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

  asked(): boolean {
    return existsSync(join(this.dir, "calls")) && readFileSync(join(this.dir, "calls"), "utf8").includes('["gh",');
  }

  /** An open PR on `branch` whose one commit carries a note for `ticket`. */
  openPr(branch: string, ticket: string) {
    this.git("notes", "--ref=fabrika", "add", "-f", "-m", JSON.stringify({ step: "build", ticket }), this.base);
    put(
      join(this.dir, "prs.json"),
      JSON.stringify(
        open([
          {
            number: 609,
            headRefName: branch,
            commits: { totalCount: 1, nodes: [{ commit: { oid: this.base } }] },
          },
        ]),
      ),
    );
  }
}

describe("T321 K4 named paths, ownership and format, today's tooling", () => {
  // Plants: read the first .box on the branch; read a stale file whose box folder is gone.
  // themes tests, 2026-11-09: a stale themes-tests3.box on the same branch, with an old plan
  // hash, refused the commits of the box that was really running.
  it("K4 reads the facts of the box it runs in, never a stale box on the same branch", () => {
    each(["own", "stale-only", "live-other"] as const, (kind) =>
      withRepo([["src/owned.ts", "tests"]], (r) => {
        const facts = readFileSync(join(r.boxes, "state/one.box"), "utf8");
        const stale = facts.replace(/plan-sha256: .*/, `plan-sha256: ${"0".repeat(64)}`);

        for (const name of ["a", "b", "c", "zz"]) {
          put(join(r.boxes, `state/${name}.box`), stale);
        }

        if (kind !== "own") {
          rmSync(join(r.boxes, "state/one.box"));
        }

        if (kind === "live-other") {
          mkdirSync(join(r.boxes, "live"));
          put(join(r.boxes, "state/live.box"), facts);
        }

        r.changed("src/owned.ts");
        const got = r.commit("tests", ["src/owned.ts"]);
        // stale-only: no live box on the branch, so there is no plan to check, as outside a box.
        expect(got.code, got.text).toBe(0);
        expect(got.text).not.toMatch(/hash mismatch/);
      }),
    );
  });

  // scenario: a case-only rename, as a box agent leaves one on a Mac's disk (ticket 573): git keeps
  // the index's old name, so without care the commit still holds `src/old.ts`. Plants: skip the
  // old entry's removal; drop a tracked file whose name only looks alike.
  it("scenario: a case-only rename, with or without a text change, commits the new name and drops the old", () => {
    each(["same text", "new text"] as const, (kind) =>
      withRepo(
        [
          ["src/old.ts", "tests"],
          ["src/Old.ts", "tests"],
        ],
        (r) => {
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
        },
      ),
    );
  });

  // Plant: drop the staged-index refusal. Both routes must preserve the index and checkout.
  it("K4 refuses an occupied index with exit 4 before staging or signing", () => {
    fc.assert(
      fc.property(word, (name) => {
        each([false, true], (only) =>
          withRepo(
            [
              ["src/owned.ts", "tests"],
              ["src/foreign.ts", "tests"],
            ],
            (r) => {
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
              expect(r.signs()).toEqual([]);
            },
          ),
        );
      }),
      { ...options, seed: 119120 },
    );
  });

  // Plant: match owners by prefix, allowing owned.tsx via the owned.ts row; skip unknown paths.
  it("K4 commits only paths owned by this step, including normalized ./ names", () => {
    fc.assert(
      fc.property(word, fc.constantFrom<Step>("tests", "build", "lead", "fix"), fc.boolean(), (name, step, dot) => {
        // A fix round takes tests' and build's paths: its own row is build's, its foreign one lead's.
        const own = step === "fix" ? "build" : step;
        const other = step === "tests" ? "build" : step === "fix" ? "lead" : "tests";

        each(["owned", "foreign", "prefix", "unknown"], (kind) =>
          withRepo(
            [
              ["src/owned.ts", own],
              ["src/foreign.ts", other],
            ],
            (r) => {
              const path =
                kind === "owned"
                  ? "src/owned.ts"
                  : kind === "foreign"
                    ? "src/foreign.ts"
                    : kind === "prefix"
                      ? "src/owned.tsx"
                      : `src/${name}-unknown.ts`;

              r.changed(path);
              const got = r.commit(step, [(dot ? "./" : "") + path]);
              expect(got.code).not.toBeNull();

              if (kind === "owned") {
                expect(got.code, got.text).toBe(0);
                expect(r.git("show", "--format=", "--name-only", "HEAD").trim()).toBe(path);
              } else {
                expect(got.code, got.text).not.toBe(0);
                expect(got.text).toMatch(/not_owner|owner|unknown/);
                expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
                expect(r.signs()).toEqual([]);
              }
            },
          ),
        );
      }),
      options,
    );
  });

  // Plant: exact-only lookup (refuses a shot under the docs/ row), a plain string prefix
  // (docs/shots/ also owning docs/shotsx/), or a '..' part escaping the row.
  it("K4 a row ending in / owns every file under it, and nothing beside it", () => {
    fc.assert(
      // SAFETY: "tests", "build" and "lead" are each a member of Owner, so these only widen a literal.
      fc.property(word, fc.constantFrom("tests" as Owner, "build" as Owner, "lead" as Owner), (name, step) => {
        each(["under", "deeper", "beside", "escape"], (kind) =>
          withRepo(
            [
              ["docs/shots/", step],
              ["src/foreign.ts", step === "tests" ? "build" : "tests"],
            ],
            (r) => {
              const path =
                kind === "under"
                  ? `docs/shots/${name}.png`
                  : kind === "deeper"
                    ? `docs/shots/${name}/one.png`
                    : kind === "beside"
                      ? `docs/shotsx/${name}.png`
                      : "docs/shots/../src/foreign.ts";

              r.changed(kind === "escape" ? "src/foreign.ts" : path);
              const got = r.commit(step, [path]);
              expect(got.code).not.toBeNull();

              if (kind === "under" || kind === "deeper") {
                expect(got.code, got.text).toBe(0);
                expect(r.git("show", "--format=", "--name-only", "HEAD").trim()).toBe(path);
              } else {
                expect(got.code, got.text).not.toBe(0);
                expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
                expect(r.signs()).toEqual([]);
              }
            },
          ),
        );
      }),
      options,
    );
  });

  // The exam is the test writer's (nobody-writes-their-own-exam.md): a tests commit takes an exam
  // path the plan gives to no step. 2026-11-11: three tests steps lost their laws to not_owner on a
  // renamed test file, a fixture test and .oxlintrc.json the plan did not name.
  // A fix round (0177) is tests and build in one agent: it takes a path the plan gives to either,
  // and an exam path the plan gives to no step, signs nothing, and still stops at lead's rows.
  // Plants: allow every unlisted path; allow an exam path the plan gives to build or lead, or one
  // under another step's / row; allow it for build, lead or mutation; check build's owner first;
  // let fix take any path; drop fix from the unlisted-exam exception; keep build's exam refusal
  // (exit 3) for fix; sign a fix commit as build.
  it("K4 a tests commit takes an exam path the plan gives to no step, and nothing else of another's", () => {
    const exam = [
      (name: string) => `.agents/skills/${name}/scripts/${name}.test.ts`,
      (name: string) => `next/${name}/${name}.test.ts`,
      (name: string) => `fixtures/next/${name}.json`,
      () => ".oxlintrc.json",
    ];

    const plain = [(name: string) => `src/${name}-unknown.ts`, (name: string) => `next/${name}/${name}.ts`];

    type Row = "none" | "tests" | "build" | "lead" | "build-folder";

    fc.assert(
      fc.property(
        word,
        fc.boolean(),
        fc.nat(3),
        fc.constantFrom<Row>("none", "tests", "build", "lead", "build-folder"),
        fc.constantFrom<Step>("tests", "build", "lead", "mutation", "fix"),
        (name, isExam, pick, row, step) => {
          const path = isExam ? exam[pick % exam.length]!(name) : plain[pick % plain.length]!(name);
          const rows: Array<[string, string]> = [["src/owned.ts", "tests"]];

          if (row === "build-folder") {
            rows.push([path.slice(0, path.lastIndexOf("/") + 1) || "src/", "build"]);
          } else if (row !== "none") {
            rows.push([path, row]);
          }

          withRepo(rows, (r) => {
            r.changed(path, path.endsWith(".json") ? "[]\n" : 'export const value = "changed";\n');
            const got = r.commit(step, [path]);
            const owner = row === "build-folder" && path.includes("/") ? "build" : row;

            const allowed =
              owner === step ||
              (step === "mutation" && owner === "tests") ||
              (step === "fix" && (owner === "tests" || owner === "build")) ||
              ((step === "tests" || step === "fix") && owner === "none" && isExam);

            // The build's exam refusal (exit 3) comes before any owner check.
            const code = step === "build" && isExam ? 3 : allowed ? 0 : 1;
            expect(
              {
                code: got.code,
                head: r.git("rev-parse", "HEAD").trim() === r.base ? "base" : "new",
                notOwner: got.text.includes(`not_owner: ${path}`),
                signs: r.signs().length,
              },
              got.text,
            ).toEqual({
              code,
              head: code ? "base" : "new",
              notOwner: code === 1,
              // A fix commit signs nothing.
              signs: code || step === "fix" ? 0 : 1,
            });
            expect(r.git("show", "--format=", "--name-only", "HEAD").trim().split("\n").includes(path)).toBe(!code);
          });
        },
      ),
      // pinned: each refusal and the one new yes, so a sample can never skip them: unlisted exam
      // path as tests (yes), as build (exit 3), as lead and mutation (no); an exam path the plan
      // gives to build or lead, or under build's / row, as tests (no); an unlisted plain path as tests.
      {
        ...options,
        // numRuns must cover every pinned example, or fast-check drops the ones past it (it ran 6 of 9).
        numRuns: 20,
        examples: [
          ["one", true, 0, "none", "tests"],
          ["one", true, 3, "none", "tests"],
          ["one", true, 0, "none", "build"],
          ["one", true, 1, "none", "lead"],
          ["one", true, 2, "none", "mutation"],
          ["one", true, 0, "build", "tests"],
          ["one", true, 1, "lead", "tests"],
          ["one", true, 0, "build-folder", "tests"],
          ["one", false, 0, "none", "tests"],
          // fix: an unlisted exam path (yes), one the plan gives to tests, build or build's / row
          // (yes), one it gives to lead (no), an unlisted plain path (no), a build-owned plain path (yes).
          ["one", true, 0, "none", "fix"],
          ["one", true, 1, "tests", "fix"],
          ["one", true, 2, "build", "fix"],
          ["one", true, 0, "build-folder", "fix"],
          ["one", true, 1, "lead", "fix"],
          ["one", false, 0, "none", "fix"],
          ["one", false, 0, "build", "fix"],
        ],
      },
    );
  }, 180_000);

  // scenario: what the new yes must not open. A deletion is checked as any other path, so a
  // deleted unlisted exam path commits as tests and stays refused when the plan gives it to build.
  // The exam list is the box base's, so a list widened in an earlier commit or in the same one
  // takes no product path. A fix round (0177) reads the same list the same way.
  // Plants: skip deletions; read the checkout's or HEAD's exam-paths.json.
  it("scenario: a deleted unlisted exam path commits as tests, and a widened exam list takes nothing", () => {
    const fixture = ".agents/skills/lead/scripts/fixture.test.ts";

    const widened = (r: Repo) => {
      const list = JSON.parse(readFileSync(join(r.repo, "exam-paths.json"), "utf8"));
      r.changed("exam-paths.json", `${JSON.stringify([...list, { ...list[0], glob: "src/**" }])}\n`);
    };

    // A fix round also takes build's rows, so a path the plan gives to build is no refusal for it.
    const cases = (["tests", "fix"] as const).flatMap((step) =>
      (["delete", "delete-build", "widened-before", "widened-same"] as const)
        .filter((kind) => !(step === "fix" && kind === "delete-build"))
        .map((kind) => ({ step, kind })),
    );

    each(cases, ({ step, kind }) =>
      withRepo(kind === "delete-build" ? [[fixture, "build"]] : [["src/owned.ts", "tests"]], (r) => {
        let paths = [fixture];

        if (kind === "delete" || kind === "delete-build") {
          rmSync(join(r.repo, fixture));
        } else {
          widened(r);

          if (kind === "widened-before") {
            r.git("commit", "-q", "-am", "an earlier quest commit widens the exam");
            paths = ["src/new-unknown.ts"];
          } else {
            paths = ["exam-paths.json", "src/new-unknown.ts"];
          }

          r.changed("src/new-unknown.ts");
        }

        const head = r.git("rev-parse", "HEAD").trim();
        const got = r.commit(step, paths);
        const ok = kind === "delete";
        expect(
          {
            code: got.code,
            moved: r.git("rev-parse", "HEAD").trim() !== head,
            notOwner: got.text.match(/not_owner: (\S+)/)?.[1] ?? null,
            signs: r.signs().length,
          },
          got.text,
        ).toEqual({
          code: ok ? 0 : 1,
          moved: ok,
          notOwner: ok ? null : kind === "delete-build" ? fixture : "src/new-unknown.ts",
          // Only a tests commit is signed.
          signs: ok && step === "tests" ? 1 : 0,
        });
        expect(r.git("show", "--format=", "--name-status", "HEAD").trim() === `D\t${fixture}`).toBe(ok);
      }),
    );
  });

  // Plant: accept folders or '.', silently include an unrelated edit, or let -A become an option.
  it("K4 refuses dot, -A and folders before staging anything", () => {
    fc.assert(
      fc.property(word, (name) => {
        each([".", "-A", "src", "./src/", `src/${name}/`], (path) =>
          withRepo(
            [
              ["src/owned.ts", "tests"],
              ["-A", "tests"],
            ],
            (r) => {
              r.changed("src/owned.ts");
              r.changed("-A");
              r.changed(`src/${name}/other.ts`);
              const got = r.commit("tests", [path]);
              expect(got.code, got.text).not.toBe(0);
              expect(got.text).toMatch(/named|path|folder|directory/);
              expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
              expect(r.git("diff", "--cached", "--name-only")).toBe("");
            },
          ),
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
        withRepo([["src/owned.ts", "tests"]], (r) => {
          rmSync(join(r.boxes, "state/one.box"));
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
        withRepo(
          [
            [".claude/skills/one", "tests"],
            ["src/owned.ts", "tests"],
          ],
          (r) => {
            mkdirSync(join(r.repo, ".claude/skills"), { recursive: true });
            symlinkSync("../../src", join(r.repo, ".claude/skills/one"));
            expect(r.commit("tests", ["src"], only).code).not.toBe(0);
            const got = r.commit("tests", [".claude/skills/one"], only);
            expect(got.code, got.text).toBe(0);
            expect(r.git("show", "--name-only", "--format=", "HEAD").trim()).toBe(".claude/skills/one");
            expect(r.git("ls-tree", "HEAD", ".claude/skills/one")).toMatch(/^120000 /);
          },
        ),
      ),
      { ...options, numRuns: 2 },
    );
  });

  // Plant: check the working file instead of the staged bytes, or skip staged formatting.
  it("K4 refuses unformatted staged content and accepts formatted content", () => {
    fc.assert(
      fc.property(word, (name) => {
        each([false, true], (formatted) =>
          withRepo([["src/owned.ts", "tests"]], (r) => {
            r.changed(
              "src/owned.ts",
              formatted ? `export const value = "${name}";\n` : `export   const value={name:'${name}',other: 1}\n`,
            );
            const got = r.commit("tests", ["src/owned.ts"]);
            expect(got.code, got.text).toBe(formatted ? 0 : 1);

            if (!formatted) {
              expect(got.text).toMatch(/not_formatted|format/);
              expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
              expect(r.signs()).toEqual([]);
            }
          }),
        );
      }),
      options,
    );
  });

  // scenario: package-manager startup is unavailable; the installed formatter still works.
  it("scenario: staged formatting uses the installed formatter in a folder without a package", () => {
    withRepo(
      [
        ["src/owned.ts", "tests"],
        ["field/one.json", "tests"],
      ],
      (r) => {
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
        expect(r.signs()).toEqual([]);
        expect(r.published()).toEqual([]);
      },
    );
  });

  // scenario: missing tools and failed starts must not be reported as bad staged formatting.
  it("scenario: formatter startup failures commit nothing and keep diagnostics free of tool output", () => {
    each(["missing", "not-executable", "failed"] as const, (kind) =>
      withRepo([["src/owned.ts", "tests"]], (r) => {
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
        expect(r.signs()).toEqual([]);
        expect(r.published()).toEqual([]);
      }),
    );
  });

  // scenario: a failure that is no refusal (here a temp folder that cannot be made) ended with exit 1 and nothing on stderr.
  // Plant: drop the catch-all in the script's last pipe; the run ends with no `stepcommit:` line.
  it("scenario: a failure that is no refusal is one stepcommit line, exit 1, and leaves nothing staged", () => {
    withRepo([["src/owned.ts", "tests"]], (r) => {
      r.changed("src/owned.ts");
      const kept = r.env.TMPDIR;
      r.env.TMPDIR = join(r.dir, "no-such-folder");
      const got = r.commit("tests", ["src/owned.ts"]);
      r.env.TMPDIR = kept;
      expect(got.code, got.text).toBe(1);
      expect(got.text).toMatch(/^stepcommit: \S/m);
      expect(got.text).toContain("no-such-folder");
      expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
      expect(r.git("diff", "--cached", "--name-only")).toBe("");
    });
  });

  // Plant: run oxfmt against the working file, ignoring the bytes git add actually staged.
  it("K4 a formatted working file cannot hide unformatted staged bytes", () => {
    fc.assert(
      fc.property(word, (name) => {
        each([false, true], (only) =>
          withRepo([["src/owned.ts", "tests"]], (r) => {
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
            expect(r.signs()).toEqual([]);
          }),
        );
      }),
      options,
    );
  });

  // Plant: inspect only rename destinations, skip deleted paths, or validate one path at a time.
  it("K4 refuses mixed owners and checks deletion plus both rename sides before commit", () => {
    fc.assert(
      fc.property(fc.constantFrom("mixed", "delete", "rename", "exam-rename"), (kind) => {
        const exam = ".agents/skills/lead/scripts/fixture.test.ts";
        withRepo(
          [
            ["src/owned.ts", "build"],
            ["src/foreign.ts", "tests"],
            ["src/old.ts", "tests"],
            ["src/new.ts", "build"],
            [exam, "build"],
          ],
          (r) => {
            r.changed("src/owned.ts");
            let paths = ["src/owned.ts", "src/foreign.ts"];

            if (kind === "mixed") {
              r.changed("src/foreign.ts");
            } else if (kind === "delete") {
              rmSync(join(r.repo, "src/old.ts"));
              paths = ["src/old.ts"];
            } else {
              const from = kind === "exam-rename" ? exam : "src/old.ts";
              r.git("mv", from, "src/new.ts");
              r.git("restore", "--staged", "--", from, "src/new.ts");
              paths = [from, "src/new.ts"];
            }

            const got = r.commit("build", paths);
            expect(got.code, got.text).not.toBe(0);
            expect(got.text).toMatch(/not_owner|owner|exam/);
            expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
            expect(r.signs()).toEqual([]);
          },
        );
      }),
      // pinned: the plants where K4's owner check lets a path through: one side of a rename,
      // its exam-path form, a deletion and mixed owners.
      { ...options, numRuns: 4, examples: [["rename"], ["exam-rename"], ["delete"], ["mixed"]] },
    );
  });

  // Plant: --commit-only skips the gates, signs anyway, or makes more than one commit.
  // T321, 2026-11-08: all 30 repos took 69 s alone. Allow 180 s on the shared laptop;
  // keep the run count, input sizes and fresh repo per case.
  it("K4 --commit-only shares every gate and makes one unsigned commit; legacy calls still sign", () => {
    fc.assert(
      fc.property(word, (name) => {
        each([false, true], (only) =>
          each(["owned", "foreign", "folder", "format", "exam"], (kind) => {
            const exam = ".agents/skills/lead/scripts/fixture.test.ts";
            withRepo(
              [
                ["src/owned.ts", "build"],
                ["src/foreign.ts", "tests"],
                [exam, "build"],
              ],
              (r) => {
                const path = kind === "foreign" ? "src/foreign.ts" : kind === "exam" ? exam : "src/owned.ts";
                r.changed(
                  path,
                  kind === "format" ? `export const value={name:'${name}'}\n` : `export const value = "${name}";\n`,
                );
                const got = r.commit("build", [kind === "folder" ? "src" : path], only);
                expect(got.code).not.toBeNull();

                if (kind === "owned") {
                  expect(got.code, got.text).toBe(0);
                  expect(r.git("rev-list", "--count", `${r.base}..HEAD`).trim()).toBe("1");
                  expect(r.signs()).toHaveLength(only ? 0 : 1);
                } else {
                  expect(got.code, got.text).not.toBe(0);
                  expect(got.text).toMatch(/owner|exam|path|folder|format/);
                  expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
                  expect(r.signs()).toEqual([]);
                }
              },
            );
          }),
        );
      }),
      options,
    );
  }, 180_000);

  // Plant: make the new flag an alias for the legacy commit-and-sign path.
  it("K4 --commit-only makes a named owned commit without invoking the signer", () => {
    fc.assert(
      fc.property(word, fc.boolean(), (name, dot) =>
        withRepo([["src/owned.ts", "tests"]], (r) => {
          r.changed("src/owned.ts", `export const value = "${name}";\n`);
          const got = r.commit("tests", [dot ? "./src/owned.ts" : "src/owned.ts"], true);
          expect(got.code, got.text).toBe(0);
          expect(r.git("rev-list", "--count", `${r.base}..HEAD`).trim()).toBe("1");
          expect(r.signs()).toEqual([]);
        }),
      ),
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
          withRepo([["src/owned.ts", step]], (r) => {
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

        withRepo([["src/owned.ts", "tests"]], (r) => {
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
          withRepo(
            [
              [file, "tests"],
              ["src/owned.ts", "build"],
            ],
            (r) => {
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
            },
          );
        },
      ),
      options,
    );
  });

  it("a fix commit that names only product files needs no plant line", () => {
    withRepo([["src/owned.ts", "build"]], (r) => {
      r.changed("src/owned.ts");
      const done = r.commit("fix", ["src/owned.ts"], true, null);

      expect(done.code, done.text).toBe(0);
    });
  });

  it("scenario: a box's tests commit, which drive makes from the report, needs no plant line", () => {
    withRepo([["src/owned.ts", "tests"]], (r) => {
      r.changed("src/owned.ts");
      r.env.STEPCOMMIT_BOX = "one";
      const done = r.call("node", [script, "--commit-only", "tests", "321", "T321 tests: fixture", "src/owned.ts"]);

      expect(done.code, done.text).toBe(0);
    });
  });
});

describe("a lead link signs only under a real open ticket, today's tooling", () => {
  // Plants: drop the check; accept a closed ticket or issue, a made-up number or a pull request's number; refuse an open GitHub issue
  // (the kalfa build tickets are issues); pass when neither the tracker nor GitHub can be read; check --commit-only or another step;
  // ask GitHub when the tracker already knows the ticket. Ticket 0 and 9902 were made up on 2026-11-22 to get past stale_link.
  it("scenario: a signed lead commit is refused exactly when the ticket is no open tracker ticket and no open GitHub issue, so a made-up number cannot sign", () => {
    // `says` is what a refusal says; the box's own ticket is 321, so a signing case uses 321.
    type Case = { ticket: string; tracker: string; issues: string; step: Step; only: boolean; says?: string };

    // SAFETY: "lead" is a member of Owner, so this only widens a literal.
    const lead = { ticket: "321", tracker: "7", issues: "", step: "lead" as Owner, only: false };
    const unknown = "is not an open tracker ticket or an open GitHub issue";
    const cannot = "and GitHub cannot say if it is an open issue";

    const cases: Case[] = [
      { ...lead, tracker: "321 999" },
      { ...lead, issues: "321:OPEN" },
      { ...lead, tracker: "fail", issues: "321:OPEN" },
      { ...lead, issues: "321:CLOSED", says: unknown },
      { ...lead, issues: "321:PR", says: unknown },
      { ...lead, says: unknown },
      { ...lead, ticket: "0", says: unknown },
      { ...lead, ticket: "9902", tracker: "321", says: unknown },
      { ...lead, tracker: "fail", says: unknown },
      { ...lead, issues: "fail", says: cannot },
      { ...lead, tracker: "fail", issues: "fail", says: `the tracker cannot be read) ${cannot}` },
      // The unchecked ones sign under the box's ticket, which neither the tracker nor GitHub knows.
      { ...lead, only: true },
      { ...lead, step: "build" },
      { ...lead, step: "fix" },
    ];

    each(cases, ({ ticket, tracker, issues, step, only, says }) =>
      withRepo([["src/owned.ts", step === "fix" ? "build" : step]], (r) => {
        r.env.T_TICKETS = tracker;
        r.env.T_ISSUES = issues;
        r.changed("src/owned.ts");

        const got = r.call("node", [
          script,
          ...(only ? ["--commit-only"] : []),
          step,
          ticket,
          `T${ticket} ${step}: fixture`,
          "src/owned.ts",
        ]);

        const checked = step === "lead" && !only;

        if (checked && says !== undefined) {
          expect(got.code, got.text).toBe(5);
          expect(got.text).toContain(says);
          expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
          expect(r.git("diff", "--cached", "--name-only")).toBe("");
          expect(r.signs()).toEqual([]);
          // The open-PR read comes after the ticket check.
          expect(r.calls().some((call) => call.includes("graphql"))).toBe(false);
        } else {
          expect(got.code, got.text).toBe(0);
        }

        const calls = r.calls();
        const trackerKnows = tracker.split(" ").includes(ticket);
        expect(calls.some((call) => call[0] === "tickets")).toBe(checked);
        // GitHub is asked about the ticket only when the tracker does not hold it.
        expect(calls.some((call) => call[0] === "gh" && call[1] === "issue")).toBe(checked && !trackerKnows);
      }),
    );
  }, 180_000);
});

describe("T390 a lead link never lands on another branch's open PR ticket, today's tooling", () => {
  // Plants: drop the check; compare the branch without its -wip; check --commit-only or other
  // steps; pass when gh cannot be read. PRs 609, 614, 615 and 617, 2026-11-09: field-row PRs signed
  // lead under a quest's ticket, and the quest's own lead links read as stale_link.
  it("T390 refuses a signed lead commit exactly when another branch's open PR holds the ticket", () => {
    // scenario: every head place for a signed lead commit on the PR's ticket, then one change at a
    // time (another ticket, another step, --commit-only), since sampling missed the -wip plant.
    type Case = {
      location: "other" | "same" | "own-wip" | "none";
      ticket: string;
      step: Step;
      only: boolean;
    };

    // SAFETY: "lead" is a member of Owner, so this only widens a literal.
    const lead = { ticket: "321", step: "lead" as Owner, only: false };

    const cases: Case[] = [
      ...(["other", "same", "own-wip", "none"] as const).map((location) => ({ ...lead, location })),
      { ...lead, location: "other", ticket: "999" },
      { ...lead, location: "other", step: "build" },
      { ...lead, location: "other", step: "fix" },
      { ...lead, location: "other", only: true },
    ];

    each(cases, ({ location, ticket, step, only }) =>
      // A fix round takes build's rows, and no plan row is owned by "fix".
      withRepo([["src/owned.ts", step === "fix" ? "build" : step]], (r) => {
        const head = {
          other: "fabrikalfa/quest",
          same: "fabrikalfa/one",
          "own-wip": "fabrikalfa/one-wip",
        };

        if (location !== "none") {
          r.openPr(head[location], ticket);
        }

        r.changed("src/owned.ts");
        const got = r.commit(step, ["src/owned.ts"], only);
        const refused = step === "lead" && !only && location === "other" && ticket === "321";

        if (refused) {
          expect(got.code, got.text).toBe(5);
          expect(got.text).toContain("stale_link: ticket 321's open PR 609 is on fabrikalfa/quest");
          expect(got.text).toContain("Sign under a lead ticket");
          expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
          expect(r.git("diff", "--cached", "--name-only")).toBe("");
          expect(r.signs()).toEqual([]);
        } else {
          expect(got.code, got.text).toBe(0);
          // A --commit-only or fix commit signs nothing.
          expect(r.signs()).toHaveLength(only || step === "fix" ? 0 : 1);
        }

        expect(r.asked()).toBe(step === "lead" && !only);
        expect(r.compareCalls()).toEqual([]);
      }),
    );
  }, 180_000);

  // scenario: gh fails, more than 100 open PRs, or a truncated PR lacks frozen compare refs.
  it("T390 refuses a signed lead commit when open PRs cannot be read whole", () => {
    const commits = { totalCount: 251, nodes: [] };
    each(
      [
        "fail\n",
        JSON.stringify(open([], 101)),
        JSON.stringify(open([{ number: 1, headRefName: "fabrikalfa/quest", commits }])),
      ],
      (answer) =>
        withRepo([["src/owned.ts", "lead"]], (r) => {
          put(join(r.dir, "prs.json"), answer);
          r.changed("src/owned.ts");
          const got = r.commit("lead", ["src/owned.ts"]);
          expect(got.code, got.text).toBe(5);
          expect(got.text).toContain("open PRs cannot be read");
          expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
          expect(r.signs()).toEqual([]);
        }),
    );
  });

  it("T390 scenario: a stale note on commit 408 blocks the lead sign", () => {
    withRepo([["src/owned.ts", "lead"]], (r) => {
      r.openPr("fabrikalfa/quest", "321");
      const base = sha(5000);
      const oids = [...Array.from({ length: 407 }, (_, index) => sha(index + 1)), r.base];
      put(join(r.dir, "prs.json"), JSON.stringify(truncatedPr("fabrikalfa/quest", base, oids)));
      put(join(r.dir, "compare.json"), JSON.stringify(comparePages(oids, base)));
      r.changed("src/owned.ts");

      const got = r.commit("lead", ["src/owned.ts"]);

      expect(got.code, got.text).toBe(5);
      expect(got.text).toContain("stale_link: ticket 321's open PR 609 is on fabrikalfa/quest");
      expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
      expect(r.git("diff", "--cached", "--name-only")).toBe("");
      expect(r.signs()).toEqual([]);
      expect(r.published()).toEqual([]);
      expect(r.compareCalls()).toHaveLength(1);
      expect(r.compareCalls()[0]).toContain(`repos/{owner}/{repo}/compare/${base}...${r.base}?per_page=100`);
      expect(
        r
          .calls()
          .find((call) => call[0] === "gh" && call[1] === "api" && call[2] === "graphql")
          ?.join(" "),
      ).toContain("commits(first:100)");
    });
  });

  it("T390 scenario: five complete compare pages allow fallback after a PR reread", () => {
    withRepo([["src/owned.ts", "lead"]], (r) => {
      const base = sha(5000);
      const oids = [...Array.from({ length: 407 }, (_, index) => sha(index + 1)), r.base];
      put(join(r.dir, "prs.json"), JSON.stringify(truncatedPr("fabrikalfa/quest", base, oids)));
      put(join(r.dir, "compare.json"), JSON.stringify(comparePages(oids, base)));
      r.changed("src/owned.ts");

      const got = r.commit("lead", ["src/owned.ts"]);

      expect(got.code, got.text).toBe(0);
      expect(r.git("rev-parse", "HEAD").trim()).not.toBe(r.base);
      expect(r.signs()).toHaveLength(1);
      expect(r.published()).toHaveLength(1);
      expect(r.compareCalls()).toHaveLength(1);
      expect(r.calls().filter((call) => call[0] === "gh" && call[1] === "api" && call[2] === "graphql")).toHaveLength(
        2,
      );
    });
  });

  it("T390 scenario: an incomplete or malformed compare page blocks before staging", () => {
    each(
      [
        "missing-page",
        "wrong-count",
        "wrong-ahead",
        "wrong-base",
        "duplicate",
        "invalid-sha",
        "wrong-tip",
        "replaced-listed",
      ] as const,
      (fault) =>
        withRepo([["src/owned.ts", "lead"]], (r) => {
          const base = sha(5000);
          const oids = [...Array.from({ length: 407 }, (_, index) => sha(index + 1)), r.base];
          const pages = comparePages(oids, base);

          if (fault === "missing-page") {
            pages.pop();
          }

          if (fault === "wrong-count") {
            pages[0]!.total_commits -= 1;
          }

          if (fault === "wrong-ahead") {
            pages[0]!.ahead_by -= 1;
          }

          if (fault === "wrong-base") {
            pages[0]!.base_commit.sha = sha(5001);
          }

          if (fault === "duplicate") {
            pages[1]!.commits[0]!.sha = pages[0]!.commits[0]!.sha;
          }

          if (fault === "invalid-sha") {
            pages[0]!.commits[0]!.sha = "not-a-sha";
          }

          if (fault === "wrong-tip") {
            const lastPage = pages[pages.length - 1]!;
            lastPage.commits[lastPage.commits.length - 1]!.sha = sha(6000);
          }

          if (fault === "replaced-listed") {
            pages[0]!.commits[0]!.sha = sha(10000);
          }

          put(join(r.dir, "prs.json"), JSON.stringify(truncatedPr("fabrikalfa/quest", base, oids)));
          put(join(r.dir, "compare.json"), JSON.stringify(pages));
          r.changed("src/owned.ts");
          const got = r.commit("lead", ["src/owned.ts"]);

          expect(got.code, got.text).toBe(5);
          expect(got.text).toContain("open PRs cannot be read");

          if (fault === "replaced-listed") {
            expect(got.text).toContain("PR 609 compare omitted a listed PR commit");
          }

          expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
          expect(r.git("diff", "--cached", "--name-only")).toBe("");
          expect(r.signs()).toEqual([]);
          expect(r.published()).toEqual([]);
        }),
    );
  });

  it("T390 scenario: a changed head ref during compare blocks the lead sign", () => {
    withRepo([["src/owned.ts", "lead"]], (r) => {
      const base = sha(5000);
      const oids = [...Array.from({ length: 407 }, (_, index) => sha(index + 1)), r.base];
      const initial = truncatedPr("fabrikalfa/quest", base, oids);
      const moved = truncatedPr("fabrikalfa/quest", base, oids);
      moved.data.repository.pullRequests.nodes[0]!.headRefOid = sha(6000);
      put(join(r.dir, "prs.json"), JSON.stringify([initial, moved]));
      put(join(r.dir, "compare.json"), JSON.stringify(comparePages(oids, base)));
      r.changed("src/owned.ts");

      const got = r.commit("lead", ["src/owned.ts"]);

      expect(got.code, got.text).toBe(5);
      expect(got.text).toContain("open PR data changed during the check");
      expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
      expect(r.git("diff", "--cached", "--name-only")).toBe("");
      expect(r.signs()).toEqual([]);
      expect(r.published()).toEqual([]);
    });
  });
});

describe("T134 a signed commit leaves the laptop the moment it is made (0134), today's tooling", () => {
  // Plants: publish before the sign; publish on --commit-only or in a box's sign worktree; pass when
  // the publish fails.
  it("scenario: a signed commit is published on its own branch, after the sign; --commit-only is not", () => {
    // scenario: the two routes of one commit, signed and commit-only, on the same tree.
    each([false, true], (only) =>
      withRepo([["src/owned.ts", "tests"]], (r) => {
        r.changed("src/owned.ts");
        const got = r.commit("tests", ["src/owned.ts"], only);
        expect(got.code, got.text).toBe(0);
        expect(r.published()).toEqual(only ? [] : [["publish", "fabrikalfa/one"]]);
        const calls = existsSync(join(r.dir, "calls")) ? readFileSync(join(r.dir, "calls"), "utf8") : "";
        expect(only || calls.indexOf('["commits"') < calls.indexOf('["publish"')).toBe(true);
      }),
    );
  });

  it("scenario: a box's commit, in drive's sign worktree, is left for the host part to push", () => {
    // scenario: STEPCOMMIT_BOX names the box; drive.ts's pushing phase pushes its commit next.
    withRepo([["src/owned.ts", "tests"]], (r) => {
      r.env.STEPCOMMIT_BOX = "one";
      r.changed("src/owned.ts");
      const got = r.commit("tests", ["src/owned.ts"]);
      expect(got.code, got.text).toBe(0);
      expect(r.signs()).toHaveLength(1);
      expect(r.published()).toEqual([]);
    });
  });

  it("scenario: a publish that fails exits 6 and says so, with the commit made and signed", () => {
    // scenario: the bot's push is refused; the commit step must fail, never pass quietly.
    withRepo([["src/owned.ts", "tests"]], (r) => {
      r.env.T134_PUBLISH = "fail";
      r.changed("src/owned.ts");
      const got = r.commit("tests", ["src/owned.ts"]);
      expect(got.code, got.text).toBe(6);
      expect(got.text).toContain("committed and signed, but not pushed (0134)");
      expect(got.text).toContain("publish.ts fabrikalfa/one");
      expect(r.git("rev-list", "--count", `${r.base}..HEAD`).trim()).toBe("1");
      expect(r.signs()).toHaveLength(1);
    });
  });
});

describe("T1610 a fix round's commit (0177): one agent writes the law and the fix, and nothing is signed", () => {
  const fixture = ".agents/skills/lead/scripts/fixture.test.ts";

  // F1. One fix commit holds all three kinds of path a fix round may take: an exam path the plan
  // gives to tests, a product path it gives to build, and an exam path it gives to no step.
  // Plants: keep build's exit 3 refusal for fix; sign a fix commit as build; skip the push; drop fix
  // from the unlisted-exam exception.
  it("F1 scenario: one fix commit holds a tests-owned exam path, a build-owned path and an unlisted exam path, unsigned and pushed", () => {
    withRepo(
      [
        [fixture, "tests"],
        ["src/owned.ts", "build"],
      ],
      (r) => {
        const unlisted = ".oxlintrc.json";
        r.changed(fixture);
        r.changed("src/owned.ts");
        r.changed(unlisted, "[]\n");
        const paths = [fixture, "src/owned.ts", unlisted];
        const got = r.commit("fix", paths);

        expect(got.code, got.text).toBe(0);
        expect(r.git("rev-list", "--count", `${r.base}..HEAD`).trim()).toBe("1");
        expect(r.git("show", "--format=", "--name-only", "HEAD").trim().split("\n").sort()).toEqual([...paths].sort());
        expect(r.signs()).toEqual([]);
        expect(r.published()).toEqual([["publish", "fabrikalfa/one"]]);
      },
    );
  });

  // F2. A fix round stops where the plan gives a path to lead, and at a plain path it lists for
  // nobody; nothing is committed and the index is restored, as for the other steps. Plant: let fix
  // take any path.
  it("F2 a fix commit refuses a path the plan gives to lead or to nobody, and commits nothing", () => {
    fc.assert(
      fc.property(word, (name) => {
        const unknown = `src/${name}-unknown.ts`;

        each(
          [
            { kind: "lead", row: ["src/foreign.ts", "lead"], path: "src/foreign.ts" },
            { kind: "lead-exam", row: [fixture, "lead"], path: fixture },
            { kind: "nobody", row: ["src/foreign.ts", "tests"], path: unknown },
          ] as const,
          ({ row, path }) =>
            withRepo(
              [
                ["src/owned.ts", "build"],
                [row[0], row[1]],
              ],
              (r) => {
                r.changed("src/owned.ts");
                r.changed(path);
                const got = r.commit("fix", ["src/owned.ts", path]);

                expect(got.code, got.text).toBe(1);
                expect(got.text).toContain(`not_owner: ${path}`);
                expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
                expect(r.git("diff", "--cached", "--name-only")).toBe("");
                expect(r.signs()).toEqual([]);
                expect(r.published()).toEqual([]);
              },
            ),
        );
      }),
      { ...options, seed: 119120 },
    );
  });

  // F4. Fix is the only new step. Build keeps its exit 3 on an exam path, even one the plan gives to
  // it. The other steps' answers are pinned in the K4 laws above, which now draw fix too.
  // Plant: drop build's exam refusal.
  it("F4 scenario: build still refuses an exam path with exit 3", () => {
    withRepo([[fixture, "build"]], (r) => {
      r.changed(fixture);
      const got = r.commit("build", [fixture]);

      expect(got.code, got.text).toBe(3);
      expect(got.text).toContain("a build may not commit exam paths");
      expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
      expect(r.signs()).toEqual([]);
    });
  });

  // F4. Any step name outside the five exits 2 and commits nothing. Plant: let any step name through.
  it("F4 an unknown step exits 2 and commits nothing", () => {
    const valid = new Set(["tests", "build", "mutation", "lead", "fix"]);

    fc.assert(
      fc.property(
        fc.oneof(word, fc.stringMatching(/^[A-Z][a-zA-Z]{0,8}$/)).filter((step) => !valid.has(step)),
        (step) =>
          withRepo([["src/owned.ts", "build"]], (r) => {
            r.changed("src/owned.ts");
            const got = r.call("node", [script, step, "321", "T321 fix: fixture", "src/owned.ts"]);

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

  // F5. A fix commit is pushed like a signed one, and a refused push is exit 6 with the commit made
  // and nothing claimed as signed. --commit-only and a box's own commit push nothing. Plants: say
  // "signed" for fix; pass when the push fails; push on --commit-only or in a box.
  it("F5 scenario: a fix commit whose push fails exits 6 with the commit made and no claim it was signed", () => {
    withRepo([["src/owned.ts", "build"]], (r) => {
      r.env.T134_PUBLISH = "fail";
      r.changed("src/owned.ts");
      const got = r.commit("fix", ["src/owned.ts"]);

      expect(got.code, got.text).toBe(6);
      expect(got.text).toContain("committed, but not pushed (0134)");
      expect(got.text).not.toContain("signed");
      expect(got.text).toContain("publish.ts fabrikalfa/one");
      expect(r.git("rev-list", "--count", `${r.base}..HEAD`).trim()).toBe("1");
      expect(r.signs()).toEqual([]);
    });
  });

  it("F5 scenario: --commit-only and a box's commit make the fix commit and push nothing", () => {
    each(["commit-only", "box"] as const, (route) =>
      withRepo([["src/owned.ts", "build"]], (r) => {
        r.env.T134_PUBLISH = "fail";

        if (route === "box") {
          r.env.STEPCOMMIT_BOX = "one";
        }

        r.changed("src/owned.ts");
        const got = r.commit("fix", ["src/owned.ts"], route === "commit-only");

        expect(got.code, got.text).toBe(0);
        expect(r.git("rev-list", "--count", `${r.base}..HEAD`).trim()).toBe("1");
        expect(r.signs()).toEqual([]);
        expect(r.published()).toEqual([]);
      }),
    );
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
          withRepo([["src/owned.ts", "tests"]], (r) => {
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
            expect(r.signs()).toEqual(only ? [] : [expect.anything()]);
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
          withRepo(
            [
              ["src/owned.ts", "tests"],
              ["src/owned.tsx", "tests"],
            ],
            (r) => {
              merge(r, name, true);
              r.changed("src/owned.ts", `export const value = "resolved-${name}";\n`);
              r.changed("src/owned.tsx", `export const value = "other-${name}";\n`);

              const unnamed = r.commit("tests", ["src/owned.tsx"], only);

              expect(unnamed.code, unnamed.text).toBe(4);
              expect(merging(r)).toBe(true);
              expect(r.git("rev-list", "--count", `${r.base}..HEAD`).trim()).toBe("1");
              expect(r.signs()).toEqual([]);

              const named = r.commit("tests", ["src/owned.ts", "src/owned.tsx"], only);

              expect(named.code, named.text).toBe(0);
              expect(merging(r)).toBe(false);
              expect(r.git("rev-list", "--parents", "-n", "1", "HEAD").trim().split(" ")).toHaveLength(3);
              expect(r.git("show", "HEAD:src/owned.ts")).toBe(`export const value = "resolved-${name}";\n`);
              expect(r.git("show", "HEAD:src/owned.tsx")).toBe(`export const value = "other-${name}";\n`);
            },
          ),
        );
      }),
      options,
    );
  });

  it("scenario: a staged path the merge did not bring, or changed after it, still refuses with exit 4", () => {
    fc.assert(
      fc.property(word, fc.constantFrom("a stray file", "a merged file edited again"), (name, stray) => {
        each([false, true], (only) =>
          withRepo(
            [
              ["src/owned.ts", "tests"],
              ["src/owned.tsx", "tests"],
            ],
            (r) => {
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
              expect(r.signs()).toEqual([]);
            },
          ),
        );
      }),
      options,
    );
  });
});

describe("a commit that names a .ts file runs its package's typecheck, as CI does, today's tooling", () => {
  // Plant: skip the typecheck, or run it for a commit that holds no .ts file.
  it("scenario: a failing typecheck refuses the commit and prints the error; a passing one, and a commit with no .ts file, commit", () => {
    for (const [verdict, path, code] of [
      ["fail", "src/owned.ts", 8],
      ["pass", "src/owned.ts", 0],
      ["fail", "src/notes.md", 0],
    ] satisfies Array<[string, string, number]>) {
      withRepo(
        [
          ["src/owned.ts", "build"],
          ["src/notes.md", "build"],
        ],
        (r) => {
          put(join(r.repo, "src/package.json"), '{"scripts":{"typecheck":"tsc --noEmit -p ."}}\n');
          r.changed(path, path.endsWith(".md") ? "notes\n" : 'export const value: string = "a";\n');
          r.env.T_TYPECHECK = verdict;
          const got = r.commit("build", [path], true);
          expect(got.code, got.text).toBe(code);
          const calls = join(r.dir, "calls");
          const ran = existsSync(calls) && readFileSync(calls, "utf8").includes("typecheck");
          expect(ran).toBe(path.endsWith(".ts"));

          if (code === 8) {
            expect(got.text).toContain("TS2322");
            expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
            expect(r.git("diff", "--cached", "--name-only").trim()).toBe("");
          }
        },
      );
    }
  });

  // Plant: run the gate for the tests step too.
  it("scenario: a tests commit in a package that does not typecheck goes through; a build or lead commit in the same state is refused", () => {
    for (const [step, code] of [
      ["tests", 0],
      ["build", 8],
      ["lead", 8],
    ] satisfies Array<[Step, number]>) {
      withRepo([["src/owned.ts", step]], (r) => {
        put(join(r.repo, "src/package.json"), '{"scripts":{"typecheck":"tsc --noEmit -p ."}}\n');
        r.changed("src/owned.ts", 'export const value: string = "a";\n');
        r.env.T_TYPECHECK = "fail";
        const got = r.commit(step, ["src/owned.ts"], true);
        expect(got.code, got.text).toBe(code);
      });
    }
  });
});

describe("a commit lints the files it commits, as CI does, today's tooling", () => {
  // Plant: drop the lint step. The repo's own linter runs here, with the repo's own config, so a fabrika rule's finding is the real one.
  it("scenario: the repo's linter refuses a committed file with a finding and prints it; a clean file commits, and a dirty file left out of the commit is not read", () => {
    for (const [path, text, code] of [
      ["src/owned.ts", "debugger;\n", 9],
      ["src/owned.ts", 'export const value = "after";\n', 0],
    ] satisfies Array<[string, string, number]>) {
      withRepo(
        [
          ["src/owned.ts", "build"],
          ["src/foreign.ts", "build"],
        ],
        (r) => {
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
        },
      );
    }
  });

  // Plant: pass the stub every staged path, or the whole repo, or skip the check for a step.
  it("scenario: the linter reads the committed JS and TS paths and nothing else, for every step, and a finding commits nothing", () => {
    for (const step of ["tests", "build", "lead"] satisfies Step[]) {
      withRepo(
        [
          ["src/owned.ts", step],
          ["src/notes.md", step],
          ["src/old.ts", step],
        ],
        (r) => {
          r.changed("src/owned.ts");
          r.changed("src/notes.md", "notes\n");
          rmSync(join(r.repo, "src/old.ts"));
          const got = r.commit(step, ["src/owned.ts", "src/notes.md", "src/old.ts"], true);
          expect(got.code, got.text).toBe(0);
          expect(r.linted()).toEqual([["src/owned.ts"]]);
        },
      );
    }

    withRepo([["src/owned.ts", "build"]], (r) => {
      r.env.T_LINT = "fail";
      r.changed("src/owned.ts");
      const got = r.commit("build", ["src/owned.ts"], true);
      expect(got.code, got.text).toBe(9);
      expect(got.text).toContain("fixture finding");
      expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
      expect(r.git("diff", "--cached", "--name-only").trim()).toBe("");
      expect(r.signs()).toEqual([]);
    });
  });
});

describe("a deleted path named on the command line commits, staged already or not, today's tooling", () => {
  // Plant: refuse every staged change before looking at the names, or add the named path a second time.
  it("scenario: a deletion commits whether it was staged by git rm first or left for the script to stage, alone or with another path", () => {
    for (const staged of [false, true]) {
      for (const also of [false, true]) {
        withRepo(
          [
            ["src/old.ts", "build"],
            ["src/owned.ts", "build"],
          ],
          (r) => {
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
          },
        );
      }
    }
  });

  // Plant: count a named path as already deleted whenever it is staged deleted, even when the file is on disk again.
  it("scenario: a named path staged as deleted that exists on disk commits its current content, not a deletion", () => {
    for (const staging of ["rm then recreate", "rm --cached"] as const) {
      withRepo([["src/old.ts", "build"]], (r) => {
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
    withRepo(
      [
        ["src/old.ts", "build"],
        ["src/owned.ts", "build"],
      ],
      (r) => {
        r.git("rm", "-q", "src/old.ts");
        r.changed("src/owned.ts");
        const got = r.commit("build", ["src/owned.ts"], true);
        expect(got.code, got.text).toBe(4);
        expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
      },
    );
  });
});

describe("a slice PR opens with a signed lead commit, today's tooling", () => {
  const empty = (r: Repo, step: Step, flags: string[], ...paths: string[]) =>
    r.call("node", [script, ...flags, step, "321", "T321 lead: open the slice", ...paths]);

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

    return r.call("node", [script, ...flags, "--empty", "--body-file", bodyFile, step, "321", `T321 ${step}: answers`]);
  };

  // Plants: let --empty commit nothing (no --allow-empty), sign with --commit-only, skip the signer or the push without it, or make more than one commit.
  it("--empty makes one commit with no files; with --commit-only it signs nothing, without it it signs and publishes", () => {
    each([true, false], (only) =>
      withRepo([], (r) => {
        const got = empty(r, "lead", [...(only ? ["--commit-only"] : []), "--empty"]);
        expect(got.code, got.text).toBe(0);
        expect(r.git("rev-list", "--count", `${r.base}..HEAD`).trim()).toBe("1");
        expect(r.git("diff", "--name-only", `${r.base}..HEAD`).trim()).toBe("");
        expect(r.git("log", "-1", "--format=%s").trim()).toBe("T321 lead: open the slice");
        expect(r.signs().map((s) => s.slice(0, 5))).toEqual(
          only ? [] : [["commits", "sign", "--step", "lead", "--ticket"]],
        );
        expect(r.published()).toHaveLength(only ? 0 : 1);
      }),
    );
  });

  // Plants: allow --empty for another step (mutation), allow it with named files, or drop the lead ticket gate.
  it("--empty is refused for mutation, with named files, and for a ticket that is not open; nothing is committed", () => {
    withRepo([["src/owned.ts", "build"]], (r) => {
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

      r.env.T_TICKETS = "999";
      const unknown = empty(r, "lead", ["--empty"]);
      expect(unknown.code, unknown.text).toBe(5);
      expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
    });
  });

  // Plant: let a lead commit with no files and no --empty through as an empty commit.
  it("a commit that names no files still needs --empty", () => {
    withRepo([], (r) => {
      const got = empty(r, "lead", ["--commit-only"]);
      expect(got.code, got.text).toBe(2);
      expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
    });
  });

  // Plants: refuse --empty for tests, build or fix, commit nothing (no --allow-empty), drop the signer for tests or build or sign for fix, ask a tests
  // commit of Survivor: lines for its plant record, skip the push, or leave the lines out of the body.
  it("an empty tests, build or fix commit carries its Survivor: lines, signed like that step's other commits", () => {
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
        withRepo([], (r) => {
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
          expect(r.signs().map((s) => s.slice(0, 5))).toEqual(
            only || step === "fix" ? [] : [["commits", "sign", "--step", step, "--ticket"]],
          );
          expect(r.published()).toHaveLength(only ? 0 : 1);
        }),
    );
  });

  // Plants: allow an empty body, allow a line that is no Survivor: line, check only that a line opens with `Survivor:`, or leave the bad line out of the refusal.
  it("an empty tests, build or fix commit with no Survivor: line, or with anything else in the body, is refused; nothing is committed", () => {
    each(["tests", "build", "fix"] satisfies Step[], (step) =>
      withRepo([], (r) => {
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

        const none = r.call("node", [script, "--commit-only", "--empty", step, "321", "T321 answers"]);
        expect(none.code, none.text).toBe(2);
        expect(r.git("rev-parse", "HEAD").trim()).toBe(r.base);
      }),
    );
  });

  // Plant: drop the check that the last commit is already empty.
  it("an empty commit right after an empty one is refused, since two on one tree break the chain; a commit that changes a file is not", () => {
    each(["build", "lead"] satisfies Step[], (step) =>
      withRepo([["src/owned.ts", "build"]], (r) => {
        const body = step === "lead" ? [] : ["--body-file", join(r.dir, "carry.md")];
        put(join(r.dir, "carry.md"), survivor);
        const again = () => r.call("node", [script, "--commit-only", "--empty", ...body, step, "321", "T321: again"]);

        r.changed("src/owned.ts");
        expect(r.commit("build", ["src/owned.ts"], true).code).toBe(0);
        expect(again().code).toBe(0);
        const second = again();
        expect(second.code, second.text).toBe(4);
        expect(second.text).toContain("already empty");
        expect(r.git("rev-list", "--count", `${r.base}..HEAD`).trim()).toBe("2");
      }),
    );
  });
});
