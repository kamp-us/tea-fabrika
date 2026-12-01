import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import * as fc from "fast-check";
import { afterEach, expect, it } from "vitest";
import { runsFor } from "../vitest/Depth.ts";
import { runAffectedLint } from "./lint-pr-affected.ts";

const repo = resolve(import.meta.dirname, "../../../..");
const scripts: Record<string, string> = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")).scripts;
const a = "apps/fabrika";
const b = "apps/fabrika-other";
const c = "apps/dependent";
const changed = `${a}/src/changed.ts`;
const full = ["run", "lint-pr"];
const scoped = ["run", "lint:oxlint", `./${a}`, `./${c}`];
const passSource = "export const example = 1;\n";
const errorSource = "export const example = (value: { mapUnsafe: number }) => value.mapUnsafe;\n";
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(errorPath?: string, realTools = errorPath !== undefined) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "affected-lint-")));
  dirs.push(root);
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const exec = (bin: string, ...argv: string[]) =>
    spawnSync(bin, argv, { cwd: root, encoding: "utf8", env: { ...process.env, TURBO_TELEMETRY_DISABLED: "1" } });
  const git = (...argv: string[]) => {
    const result = exec("git", ...argv);
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trimEnd();
  };
  const commit = () => {
    git("add", "-A");
    git("commit", "-qm", "Fixture");
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  git("config", "user.email", "fixture@example.com");
  git("config", "user.name", "Fixture");
  git("config", "commit.gpgsign", "false");
  git("config", "core.filemode", "true");
  put(".gitignore", "node_modules/\n.turbo/\nignored.ts\n");
  put(
    "package.json",
    JSON.stringify({
      name: "fixture",
      private: true,
      type: "module",
      packageManager: "pnpm@12.16.1",
      scripts: Object.fromEntries(
        Object.entries(scripts)
          .filter(([name]) => name === "lint-pr" || name === "lint-pr-affected" || name.startsWith("lint:"))
          .map(([name, script]) => [
            name,
            name === "lint:oxlint" || !name.startsWith("lint:")
              ? script
              : `node -e "process.stdout.write('PASS ${name}\\n')"`,
          ])
          .concat([["lint:oxlint-extra", "node -e \"process.stdout.write('PASS lint:oxlint-extra\\n')\""]]),
      ),
    }),
  );
  put("pnpm-workspace.yaml", "packages: ['apps/*']\nverifyDepsBeforeRun: warn\n");
  put(
    "pnpm-lock.yaml",
    `lockfileVersion: '9.0'\nimporters:\n  .: {}\n  ${a}: {}\n  ${b}: {}\n  ${c}:\n    dependencies:\n      a:\n        specifier: workspace:*\n        version: link:../fabrika\n`,
  );
  put("turbo.json", '{"futureFlags":{"affectedUsingTaskInputs":true},"tasks":{}}');
  put(".oxlintrc.json", readFileSync(join(repo, ".oxlintrc.json"), "utf8"));
  put(
    "kalfa/quality/src/oxlint/lint-pr-affected.ts",
    readFileSync(join(import.meta.dirname, "lint-pr-affected.ts"), "utf8"),
  );
  mkdirSync(join(root, "node_modules/.bin"), { recursive: true });
  for (const bin of ["turbo", "oxlint"]) {
    symlinkSync(join(repo, `node_modules/${bin}/bin/${bin}`), join(root, `node_modules/.bin/${bin}`));
  }
  put(`${a}/package.json`, '{"name":"a"}');
  put(`${b}/package.json`, '{"name":"b"}');
  put(`${c}/package.json`, '{"name":"c","dependencies":{"a":"workspace:*"}}');
  for (const dir of [a, b, c]) put(`${dir}/src/sibling.ts`, passSource);
  put(changed, passSource);
  put(`${a}/fixtures/ignored.ts`, errorSource);
  // This exact path has a root override raising max-lines; nested configs must stay disabled.
  put(`${a}/e2e.ts`, `${"// fixture line\n".repeat(1001)}${passSource}`);
  put(`${a}/.oxlintrc.json`, '{"rules":{"no-restricted-properties":"off", "max-lines":["error",2]}}');
  if (errorPath) put(errorPath, errorSource);
  if (realTools) {
    const primed = exec("pnpm", "run", "lint:oxlint", "--version");
    expect(primed.status, primed.stderr).toBe(0);
    expect(primed.stdout).toContain("Version: 1.90.0");
  }
  const base = commit();
  put(changed, "export const example = 2;\n");
  return { root, base, head: commit(), put, git, commit, exec };
}

type Fixture = ReturnType<typeof fixture>;
type Run = NonNullable<Parameters<typeof runAffectedLint>[2]>;
const inventory = [
  { name: "a", path: a },
  { name: "b", path: b },
  { name: "c", path: c },
];
const selected = inventory.filter(({ name }) => name !== "b");
const listing = (items: unknown[], count = items.length) => JSON.stringify({ packages: { count, items } });
const success = (stdout = "") => ({ status: 0, signal: null, stdout });
const failure = { status: 1, signal: null, stdout: "" };

function record(
  f: Fixture,
  overrides: {
    git?: (argv: readonly string[]) => ReturnType<Run> | undefined;
    turbo?: (filtered: boolean) => ReturnType<Run>;
    lint?: (argv: readonly string[]) => ReturnType<Run>;
  } = {},
) {
  const calls: Array<{ argv: readonly string[]; cwd: string }> = [];
  const run: Run = (bin, argv, options) => {
    if (bin === "git") return overrides.git?.(argv) ?? spawnSync(bin, argv, options);
    if (argv[0] === "exec" && argv[1] === "turbo") {
      const filtered = argv.includes(`--filter=...[${f.base}...${f.head}]`);
      return overrides.turbo?.(filtered) ?? success(listing(filtered ? selected : inventory));
    }
    expect(bin).toBe("pnpm");
    expect(options.stdio).toBe("inherit");
    calls.push({ argv, cwd: options.cwd });
    return overrides.lint?.(argv) ?? success();
  };
  return { run, calls };
}

it.each([`${a}/src/sibling.ts`, `${c}/src/sibling.ts`, `${b}/src/sibling.ts`])(
  "AL1 scenario: real Oxlint sees the unchanged diagnostic in %s only if its package is selected",
  (path) => {
    const f = fixture(path);
    const whole = f.exec("pnpm", "run", "lint:oxlint");
    expect(whole.status, whole.stderr).toBe(1);
    expect(whole.stdout).toContain(path);
    const actual = f.exec("pnpm", "run", "lint-pr-affected", "--base", f.base);
    const unrelated = path.startsWith(`${b}/`);
    expect(actual.stderr).toContain(`oxlint --deny-warnings --disable-nested-config ./${a} ./${c}`);
    expect(actual.status).toBe(unrelated ? 0 : 1);
    expect(actual.stdout.includes(path)).toBe(!unrelated);
    expect(actual.stdout).toContain("PASS lint:oxlint-extra\n");
    expect(actual.stdout).toContain("PASS lint:format\n");
    expect(actual.stdout).not.toMatch(/PASS lint:(dead|layers|boundaries)\n/);
    if (unrelated) {
      const fallback = (base: string) => {
        const result = f.exec("pnpm", "run", "lint-pr-affected", "--base", base);
        expect(result.stdout).toContain("Oxlint scope: full PR lint (");
        expect(result.stdout).toContain(path);
        expect(result.status).toBe(1);
      };
      f.put(".gitignore", "node_modules/\n.turbo/\nignored.ts\nother.tmp\n");
      f.commit();
      fallback(f.base);
      fallback(f.head);
      f.put(`${a}/src/nested/package.json`, '{"name":"not-a-workspace"}');
      const nestedBase = f.commit();
      f.put(`${a}/src/nested/changed.ts`, passSource);
      f.commit();
      fallback(nestedBase);
    }
  },
);

it("AL7 scenario: real root flags preserve exact overrides and the file-list boundary", () => {
  const f = fixture(undefined, true);
  const files = (...paths: string[]) => {
    const result = f.exec("pnpm", "run", "lint:oxlint", "--debug=files", ...paths);
    expect(result.status).toBe(0);
    return result.stdout
      .split("\n")
      .filter((line) => line.startsWith("apps/"))
      .toSorted();
  };
  const whole = files();
  expect(whole).toContain(`${b}/src/sibling.ts`);
  expect(whole).toContain(`${a}/e2e.ts`);
  expect(whole).not.toContain(`${a}/fixtures/ignored.ts`);
  const { run, calls } = record(f);
  expect(runAffectedLint(f.root, ["--base", f.base], run)).toBe(0);
  const paths = calls.find(({ argv }) => argv[1] === "lint:oxlint")?.argv.slice(2) ?? [];
  expect(files(...paths)).toEqual(whole.filter((path) => [a, c].some((dir) => path.startsWith(`${dir}/`))));
});

const blockers: Record<string, (f: Fixture) => void> = {
  "root ignore": (f) => f.put(".gitignore", "node_modules/\n.turbo/\nignored.ts\nextra\n"),
  "root config": (f) => f.put("tool.config.ts", passSource),
  lockfile: (f) => f.put("pnpm-lock.yaml", "lockfileVersion: '9.0'\n"),
  workspace: (f) => f.put("pnpm-workspace.yaml", "packages: []\n"),
  "unowned source": (f) => f.put("loose/src/new.ts", passSource),
  "unowned manifest": (f) => f.put(`${a}/src/loose/new.ts`, passSource),
  manifest: (f) => f.put(`${a}/package.json`, '{"name":"a","private":true}'),
  config: (f) => f.put(`${a}/tool.config.mts`, passSource),
  setup: (f) => f.put(`${a}/tool.setup.cjs`, passSource),
  dotfile: (f) => f.put(`${a}/.hidden.ts`, passSource),
  "dot directory": (f) => f.put(`${a}/src/.hidden/file.ts`, passSource),
  delete: (f) => rmSync(join(f.root, `${a}/src/sibling.ts`)),
  rename: (f) => {
    f.git("mv", `${a}/src/sibling.ts`, `${a}/src/renamed.ts`);
  },
  mode: (f) => chmodSync(join(f.root, changed), 0o755),
  symlink: (f) => symlinkSync("sibling.ts", join(f.root, `${a}/src/link.ts`)),
  submodule: (f) => {
    f.git("update-index", "--add", "--cacheinfo", `160000,${f.head},${a}/src/link.ts`);
  },
};

it.each(Object.keys(blockers))(
  "AL2 scenario: the %s blocker delegates to full PR lint despite a valid leaf change",
  (name) => {
    const f = fixture();
    let base = f.base;
    if (name === "unowned manifest") {
      f.put(`${a}/src/loose/package.json`, '{"name":"loose"}');
      base = f.commit();
      f.put(changed, passSource);
    }
    blockers[name]?.(f);
    const head = name === "submodule" ? (f.git("commit", "-qm", "Gitlink"), f.git("rev-parse", "HEAD")) : f.commit();
    const { run, calls } = record({ ...f, base, head });
    expect(runAffectedLint(f.root, ["--base", base], run)).toBe(0);
    expect(calls).toEqual([{ argv: full, cwd: f.root }]);
  },
);

it.each([
  "absent",
  "unresolved",
  "abbreviated",
  "unrelated",
  "shallow",
  "staged",
  "unstaged",
  "untracked",
  "git error",
  "empty",
  "wrong root",
  "ignored",
])("AL3 scenario: Git %s never narrows unless the only scratch file is ignored", (kind) => {
  const f = fixture();
  let base = f.base;
  if (kind === "unresolved") base = "f".repeat(40);
  if (kind === "abbreviated") base = base.slice(0, 10);
  if (kind === "empty") base = f.head;
  if (kind === "unrelated") base = f.git("commit-tree", `${f.base}^{tree}`, "-m", "Orphan");
  if (kind === "shallow") f.put(".git/shallow", `${f.head}\n`);
  if (kind === "staged" || kind === "unstaged") f.put(changed, passSource);
  if (kind === "staged") f.git("add", changed);
  if (kind === "untracked") f.put(`${a}/src/scratch.ts`, passSource);
  if (kind === "ignored") f.put(`${a}/src/ignored.ts`, passSource);
  const { run, calls } = record(
    { ...f, base },
    {
      git: (argv) => (kind === "git error" && argv.includes("diff") ? failure : undefined),
    },
  );
  const cwd = kind === "wrong root" ? join(f.root, a) : f.root;
  expect(runAffectedLint(f.root, kind === "absent" ? [] : ["--base", base], run, cwd)).toBe(0);
  expect(calls.map(({ argv }) => argv[1])).toEqual(kind === "ignored" ? ["lint:oxlint", "--no-bail"] : ["lint-pr"]);
});

it.each(["replacement ref", "graft"])("AL3 pinned: a %s cannot make a sibling commit an ancestral base", (rewrite) => {
  const f = fixture();
  const sibling = f.git("commit-tree", `${f.base}^{tree}`, "-p", f.base, "-m", "Sibling");
  const ancestry = () => f.exec("git", "merge-base", "--is-ancestor", sibling, f.head).status;
  expect(ancestry()).toBe(1);
  if (rewrite === "replacement ref") {
    const replacement = f.git("commit-tree", `${f.head}^{tree}`, "-p", sibling, "-m", "Replacement");
    f.git("replace", f.head, replacement);
  } else {
    f.put(".git/info/grafts", `${f.head} ${sibling}\n`);
  }
  expect(ancestry()).toBe(0);
  expect(f.git("status", "--porcelain=v1")).toBe("");

  const { run, calls } = record({ ...f, base: sibling });
  expect(runAffectedLint(f.root, ["--base", sibling], run)).toBe(0);
  expect(calls).toEqual([{ argv: full, cwd: f.root }]);
});

it("AL3 scenario: a tracked edit during Turbo selection delegates once to full PR lint", () => {
  const f = fixture();
  let selectedAfterEdit = false;
  const { run, calls } = record(f, {
    turbo: (filtered) => {
      if (!filtered) return success(listing(inventory));
      f.put(changed, passSource);
      selectedAfterEdit = true;
      return success(listing(selected));
    },
  });
  expect(runAffectedLint(f.root, ["--base", f.base], run)).toBe(0);
  expect(selectedAfterEdit).toBe(true);
  expect(calls).toEqual([{ argv: full, cwd: f.root }]);
});

it.each([
  "failure",
  "json",
  "count",
  "duplicate inventory",
  "duplicate selection",
  "unsafe",
  "file",
  "symlink",
  "manifest",
  "root",
  "unknown",
  "mismatched path",
  "empty",
  "owner",
  "all",
])("AL4 scenario: Turbo %s delegates to full PR lint", (kind) => {
  const f = fixture();
  const inventories: Record<string, unknown[]> = {
    "duplicate inventory": [...inventory, inventory[0]],
    unsafe: [...inventory, { name: "unsafe", path: `${a}/../${a}` }],
    file: [...inventory, { name: "file", path: changed }],
    manifest: [...inventory, { name: "wrong", path: `${a}/src` }],
  };
  const selections: Record<string, unknown[]> = {
    "duplicate selection": [...selected, selected[0]],
    root: [...selected, { name: "//", path: "." }],
    unknown: [...selected, { name: "unknown", path: b }],
    "mismatched path": [{ name: "a", path: b }],
    empty: [],
    owner: selected.filter(({ name }) => name !== "a"),
    all: inventory,
  };
  // An ignored path is visible on disk without making the test fail the worktree check.
  if (kind === "symlink") {
    symlinkSync(join(f.root, a), join(f.root, "node_modules-link"), "dir");
    f.put(".git/info/exclude", "node_modules-link\n");
  }
  const { run, calls } = record(f, {
    turbo: (filtered) => {
      if (kind === "failure") return failure;
      if (kind === "json") return success("not JSON");
      if (kind === "count") return success(listing(inventory, 5));
      return success(
        listing(
          filtered
            ? (selections[kind] ?? selected)
            : (inventories[kind] ??
                (kind === "symlink" ? [...inventory, { name: "link", path: "node_modules-link" }] : inventory)),
        ),
      );
    },
  });
  expect(runAffectedLint(f.root, ["--base", f.base], run)).toBe(0);
  expect(calls).toEqual([{ argv: full, cwd: f.root }]);
});

it("AL5 property: both pass groups run without retry and preserve the live PR script selection", () => {
  const f = fixture();
  const prPattern = /"\/(.*?)\/"/.exec(scripts["lint-pr"] ?? "")?.[1];
  expect(prPattern).toBeDefined();
  const pr = new RegExp(prPattern ?? "");
  const outcomes = [
    success(),
    failure,
    { status: null, signal: "SIGTERM" as const, stdout: "" },
    { status: null, signal: null, stdout: "", error: new Error("launch error") },
  ];
  fc.assert(
    fc.property(
      fc.constantFrom(...outcomes),
      fc.constantFrom(...outcomes),
      fc.stringMatching(/^[a-z][a-z-]{1,12}$/),
      (oxlint, other, extra) => {
        const { run, calls } = record(f, { lint: (argv) => (argv[1] === "lint:oxlint" ? oxlint : other) });
        expect(runAffectedLint(f.root, ["--base", f.base], run)).toBe(
          oxlint.status === 0 && other.status === 0 ? 0 : 1,
        );
        expect(calls).toHaveLength(2);
        expect(calls).toContainEqual({ argv: scoped, cwd: f.root });
        const rest = calls.find(({ argv }) => argv[1] === "--no-bail");
        expect(rest?.cwd).toBe(f.root);
        expect(rest?.argv).toEqual(["run", "--no-bail", expect.stringMatching(/^\/.*\/$/)]);
        const pattern = new RegExp(rest?.argv[2]?.slice(1, -1) ?? "");
        expect(pattern.test("lint:oxlint")).toBe(false);
        const names = [...Object.keys(scripts), "lint:oxlint-extra", `lint:${extra}`];
        expect(names.filter((name) => name === "lint:oxlint" || pattern.test(name))).toEqual(
          names.filter((name) => pr.test(name)),
        );
      },
    ),
    { seed: 2467, numRuns: runsFor({ fast: 10, full: 32 }) },
  );
  const { run, calls } = record(f, { lint: () => failure });
  expect(runAffectedLint(f.root, [], run)).toBe(1);
  expect(calls).toEqual([{ argv: full, cwd: f.root }]);
});
