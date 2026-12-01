import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { devNull } from "node:os";
import { join, posix, resolve } from "node:path";

type Run = (
  bin: string,
  argv: readonly string[],
  options: { cwd: string; stdio: "inherit" | "pipe"; encoding: "utf8"; env?: NodeJS.ProcessEnv },
) => Pick<SpawnSyncReturns<string>, "status" | "signal" | "stdout" | "error">;

type Scope = { _tag: "full"; reason: string } | { _tag: "affected"; paths: readonly [string, ...string[]] };
const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;
const regular = (mode: string) => mode === "100644" || mode === "100755";
const canonical = (path: string) =>
  path !== "" &&
  !path.startsWith("/") &&
  !/[\\:\u007f\ufffd]/u.test(path) &&
  [...path].every((char) => char >= " ") &&
  path.split("/").every((part) => part !== "" && part !== "." && part !== "..");

function diffPaths(output: string): string[] | undefined {
  const fields = output.split("\0");
  if (fields.pop() !== "" || fields.length === 0 || fields.length % 2 !== 0) return undefined;
  const paths: string[] = [];
  for (let i = 0; i < fields.length; i += 2) {
    const mode = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([AM])$/.exec(fields[i] ?? "");
    const path = fields[i + 1] ?? "";
    if (
      !mode ||
      !regular(mode[2] ?? "") ||
      mode[1] !== (mode[3] === "A" ? "000000" : mode[2]) ||
      !canonical(path) ||
      !/\.[cm]?[jt]s$|\.[jt]sx$/.test(path)
    )
      return undefined;
    paths.push(path);
  }
  return paths;
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : undefined;
}

function listing(json: string): Map<string, string> | undefined {
  const packages = object(object(JSON.parse(json))?.packages);
  if (!Array.isArray(packages?.items) || packages.count !== packages.items.length) return undefined;
  const names = new Map<string, string>();
  const paths = new Set<string>();
  for (const value of packages.items) {
    const { name, path } = object(value) ?? {};
    if (
      typeof name !== "string" ||
      !name ||
      name === "//" ||
      names.has(name) ||
      typeof path !== "string" ||
      !canonical(path) ||
      paths.has(path)
    )
      return undefined;
    names.set(name, path);
    paths.add(path);
  }
  return names;
}

function directories(root: string, path: string): boolean {
  let dir = root;
  return path.split("/").every((part) => {
    dir = join(dir, part);
    return lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() === true;
  });
}

function owner(root: string, path: string): string | undefined {
  let dir = posix.dirname(path);
  if (dir === "." || !directories(root, dir) || !lstatSync(join(root, path))?.isFile()) return undefined;
  for (; dir !== "."; dir = posix.dirname(dir)) {
    if (!lstatSync(join(root, dir, "package.json"), { throwIfNoEntry: false })) continue;
    const relative = path.slice(dir.length + 1);
    return relative.split("/").some((part) => part.startsWith(".")) ||
      /\.(config|setup)\./.test(posix.basename(relative))
      ? undefined
      : dir;
  }
  return undefined;
}

function lintScope(root: string, args: readonly string[], run: Run, cwd: string): Scope {
  let reason = "Git base, root or clean worktree could not be verified";
  const fallback = (): Scope => ({ _tag: "full", reason });
  // Git and Turbo must both see the committed graph, not local ancestry rewrites.
  const env = { ...process.env, GIT_NO_REPLACE_OBJECTS: "1", GIT_GRAFT_FILE: devNull };
  const output = (bin: string, ...argv: string[]) => {
    const result = run(bin, argv, { cwd: root, stdio: "pipe", encoding: "utf8", env });
    if (result.error || result.signal || result.status !== 0) throw new Error("Preflight command failed");
    return result.stdout;
  };
  const git = (...argv: string[]) => output("git", ...argv);
  const clean = () =>
    git(
      "-c",
      "core.fsmonitor=false",
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
      "--ignore-submodules=none",
    ) === "" &&
    git("ls-files", "-v", "-z")
      .split("\0")
      .slice(0, -1)
      .every((entry) => entry.startsWith("H "));
  try {
    const base = args[1]?.toLowerCase();
    if (
      args.length !== 2 ||
      args[0] !== "--base" ||
      !base ||
      !oid.test(base) ||
      realpathSync(cwd) !== root ||
      git("rev-parse", "--show-toplevel").trimEnd() !== root ||
      git("rev-parse", "--is-shallow-repository").trim() !== "false"
    )
      return fallback();
    const head = git("rev-parse", "--verify", "HEAD^{commit}").trim();
    if (!oid.test(head) || git("rev-parse", "--verify", `${base}^{commit}`).trim() !== base) return fallback();
    git("merge-base", "--is-ancestor", base, head);
    if (!clean()) return fallback();

    reason = "Git range is empty or includes unsupported changes";
    const paths = diffPaths(
      git(
        "diff",
        "--raw",
        "-z",
        "--no-abbrev",
        "--no-renames",
        "--no-ext-diff",
        "--ignore-submodules=none",
        base,
        head,
        "--",
      ),
    );
    if (!paths) return fallback();

    reason = "Affected workspace ownership or selection could not be verified";
    const turbo = (...filters: string[]) => listing(output("pnpm", "exec", "turbo", "ls", ...filters, "--output=json"));
    const inventory = turbo();
    if (
      !inventory ||
      ![...inventory].every(([name, path]) => {
        const manifest = join(root, path, "package.json");
        return (
          directories(root, path) &&
          lstatSync(manifest).isFile() &&
          object(JSON.parse(readFileSync(manifest, "utf8")))?.name === name
        );
      })
    )
      return fallback();
    const affected = turbo(`--filter=...[${base}...${head}]`);
    if (
      !affected ||
      affected.size === 0 ||
      affected.size >= inventory.size ||
      ![...affected].every(([name, path]) => inventory.get(name) === path)
    )
      return fallback();
    const selected = new Set(affected.values());
    if (paths.some((path) => !selected.has(owner(root, path) ?? ""))) return fallback();
    // A directory argument also visits nested workspaces. Don't claim a narrower selection than it can enforce.
    if (
      [...inventory.values()].some(
        (path) => !selected.has(path) && [...selected].some((dir) => path.startsWith(`${dir}/`)),
      )
    )
      return fallback();

    reason = "Git HEAD or clean worktree changed during selection";
    if (git("rev-parse", "--verify", "HEAD^{commit}").trim() !== head || !clean()) return fallback();
    const [first, ...rest] = [...selected].map((path) => `./${path}`);
    return first === undefined ? fallback() : { _tag: "affected", paths: [first, ...rest] };
  } catch {
    // Tool output and filesystem errors can contain local data; fall back without dumping them.
    return fallback();
  }
}

export function runAffectedLint(root: string, args: readonly string[], run: Run = spawnSync, cwd = root): number {
  const scope = lintScope(root, args, run, cwd);
  const lint = (...argv: string[]): boolean => {
    const result = run("pnpm", ["run", ...argv], { cwd: root, stdio: "inherit", encoding: "utf8" });
    return !result.error && !result.signal && result.status === 0;
  };
  if (scope._tag === "full") {
    process.stdout.write(`Oxlint scope: full PR lint (${scope.reason})\n`);
    return lint("lint-pr") ? 0 : 1;
  }
  process.stdout.write(`Oxlint scope: ${scope.paths.join(" ")}\n`);
  const oxlint = lint("lint:oxlint", ...scope.paths);
  // Match lint-pr's selector, excluding only the exact pass already run above.
  const others = lint("--no-bail", "/^lint:(?!(dead|layers|boundaries|oxlint)$)/");
  return oxlint && others ? 0 : 1;
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, "../../../..");
  process.exitCode = runAffectedLint(root, process.argv.slice(2), spawnSync, process.cwd());
}
