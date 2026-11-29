// The check is the only thing holding the rule that the repo is kept clean by code checks, never by discipline for workspace packages, so each case is
// planted and seen to fail or pass. Each runs the real script on a small git tree of its own.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Array as Arr, Record as Rec } from "effect";
import { afterAll, describe, expect, it } from "vitest";

const SCRIPT = join(import.meta.dirname, "workspace-reach.ts");

const home = mkdtempSync(join(tmpdir(), "workspace-reach-"));

afterAll(() => rmSync(home, { recursive: true, force: true }));

let trees = 0;

/** Runs the check on a new git tree holding these files, all staged. */
const run = (files: Readonly<Record<string, string>>) => {
  trees += 1;
  const tree = join(home, String(trees));
  mkdirSync(tree);
  spawnSync("git", ["init", "-q"], { cwd: tree });

  for (const [path, text] of Rec.toEntries(files)) {
    mkdirSync(dirname(join(tree, path)), { recursive: true });
    writeFileSync(join(tree, path), text);
    spawnSync("git", ["add", path], { cwd: tree });
  }

  const ran = spawnSync("node", [SCRIPT, tree], { encoding: "utf8" });

  return { status: ran.status, said: ran.stdout + ran.stderr };
};

const WORKSPACE = "packages:\n  - apps/*\n  - packages/*\n  - kalfa/*\n  - programs/*\n  - next/packages/*\n";

const pkg = (name: string, deps: readonly string[] = []) =>
  JSON.stringify({ name, dependencies: Rec.fromEntries(Arr.map(deps, (d) => [d, "workspace:*"])) });

describe("a workspace package", () => {
  it("scenario: one an app depends on, and one that package depends on, are reached", () => {
    const { status, said } = run({
      "pnpm-workspace.yaml": WORKSPACE,
      "package.json": pkg("root"),
      "apps/app/package.json": pkg("app", ["lib"]),
      "packages/lib/package.json": pkg("lib", ["core"]),
      "packages/core/package.json": pkg("core"),
    });

    expect(said).toContain("3 packages, every one reached");
    expect(status).toBe(0);
  });

  it("scenario: one nothing depends on fails, named by folder and name", () => {
    const { status, said } = run({
      "pnpm-workspace.yaml": WORKSPACE,
      "package.json": pkg("root"),
      "apps/app/package.json": pkg("app"),
      "programs/old/package.json": pkg("old"),
    });

    expect(status).toBe(1);
    expect(said).toContain("programs/old (old): no app, tool or root reaches it");
  });

  it("scenario: one only an unreached package depends on fails too", () => {
    const { status, said } = run({
      "pnpm-workspace.yaml": WORKSPACE,
      "package.json": pkg("root"),
      "packages/dead/package.json": pkg("dead", ["deeper"]),
      "packages/deeper/package.json": pkg("deeper"),
    });

    expect(status).toBe(1);
    expect(said).toContain("packages/dead (dead)");
    expect(said).toContain("packages/deeper (deeper)");
  });

  // Monorepo M3: the root lists no package of the workspace, so a new package edits no root file but the lockfile, and
  // a change to one package never reads as a change to the root's dependencies. Each tool names what it uses itself.
  // Plant: read the root's dependencies as starts again, with no refusal (red: exit 0).
  it("scenario: a workspace package the root package.json names fails, named, even when another package reaches it", () => {
    const { status, said } = run({
      "pnpm-workspace.yaml": WORKSPACE,
      "package.json": pkg("root", ["tool"]),
      "apps/desk/package.json": pkg("desk", ["tool"]),
      "packages/tool/package.json": pkg("tool"),
    });

    expect(said).toContain("package.json names tool, a workspace package");
    expect(status).toBe(1);
  });

  // The root's refusal reads every workspace member, next/ included, though next/ is left out of the reach check while it
  // grows. Plant: judge the root's names against the reach check's packages only (red: exit 0).
  it("scenario: a next/ package the root package.json names fails too", () => {
    const { status, said } = run({
      "pnpm-workspace.yaml": WORKSPACE,
      "package.json": pkg("root", ["early"]),
      "next/packages/early/package.json": pkg("early"),
    });

    expect(said).toContain("package.json names early, a workspace package");
    expect(status).toBe(1);
  });

  // The one root name allowed, by name, with its reason: the root's vitest.shards.ts imports it until M8 (#2504). Plant:
  // drop it from the allowed names (red: exit 1); allow every next/ package (the scenario above goes green).
  it("scenario: the root may name @kampus/vitest, and only it", () => {
    const { status } = run({
      "pnpm-workspace.yaml": WORKSPACE,
      "package.json": pkg("root", ["@kampus/vitest"]),
      "next/packages/vitest/package.json": pkg("@kampus/vitest"),
    });

    expect(status).toBe(0);
  });

  // Plant: drop `.agents` and `scripts` from the starts (red: both unreached, exit 1).
  it("scenario: the tool folders .agents and scripts are starts, so nothing needs to name them", () => {
    const { status, said } = run({
      "pnpm-workspace.yaml": `${WORKSPACE}  - .agents\n  - scripts\n`,
      "package.json": pkg("root"),
      ".agents/package.json": pkg("agents", ["tool"]),
      "scripts/package.json": pkg("scripts"),
      "packages/tool/package.json": pkg("tool"),
    });

    expect(said).toContain("3 packages, every one reached");
    expect(status).toBe(0);
  });

  it("scenario: next/ is left out while it grows, so a piece built before its app passes", () => {
    const { status } = run({
      "pnpm-workspace.yaml": WORKSPACE,
      "package.json": pkg("root"),
      "next/packages/early/package.json": pkg("early"),
    });

    expect(status).toBe(0);
  });

  it("scenario: a kalfa package nothing depends on passes, since kalfa packages are built ahead of their users", () => {
    const { status, said } = run({
      "pnpm-workspace.yaml": WORKSPACE,
      "package.json": pkg("root"),
      "kalfa/early/package.json": pkg("early"),
    });

    expect(said).toContain("1 packages, every one reached");
    expect(status).toBe(0);
  });

  it("scenario: a package.json outside the workspace globs is not a package", () => {
    const { status } = run({
      "pnpm-workspace.yaml": WORKSPACE,
      "package.json": pkg("root"),
      "fixtures/toy/package.json": pkg("toy"),
    });

    expect(status).toBe(0);
  });

  it("scenario: no pnpm-workspace.yaml is a read failure, never clean", () => {
    const { status } = run({ "package.json": pkg("root") });
    expect(status).toBe(2);
  });
});
