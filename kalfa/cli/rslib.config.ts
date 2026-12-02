import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join, relative } from "node:path";
import { defineConfig } from "@rslib/core";

const pkg = realpathSync(import.meta.dirname);
const root = join(pkg, "../..");
const manifest = join(pkg, "package.json");

// A build checks its own checkout, never an index, work tree or config selected by the caller.
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith("GIT_"))),
  GIT_CONFIG_GLOBAL: devNull,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_NO_REPLACE_OBJECTS: "1",
};

const gitWithEnv =
  (env: NodeJS.ProcessEnv) =>
  (cwd: string, command: string, ...args: ReadonlyArray<string>): string => {
    const result = spawnSync(
      "git",
      [
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.untrackedCache=false",
        "-c",
        "core.trustctime=true",
        "-c",
        "core.checkStat=default",
        command,
        ...args,
      ],
      { cwd, env, encoding: "utf8" },
    );

    if (result.error?.code === "ENOENT") throw new Error("CLI build requires Git.");
    if (result.status !== 0) throw new Error(`CLI build could not run Git ${command}.`);
    return result.stdout;
  };

const git = gitWithEnv(env);

const checkTracked = (revision: string): void => {
  // Start with no cached stat data so matching timestamps cannot hide a tracked edit.
  const folder = mkdtempSync(join(tmpdir(), "kalfa-cli-index-"));
  try {
    const coldGit = gitWithEnv({ ...env, GIT_INDEX_FILE: join(folder, "index") });
    coldGit(root, "read-tree", revision);
    coldGit(root, "update-index", "--really-refresh");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
};

const readVersion = (read: () => string): string => {
  try {
    const json: { readonly version?: unknown } = JSON.parse(read());
    if (typeof json.version === "string" && json.version.length > 0) return json.version;
  } catch {
    // A parser or file error can carry local text or paths.
  }
  throw new Error("CLI build could not read the package version.");
};

const capture = () => {
  if (git(pkg, "rev-parse", "--show-toplevel").replace(/\r?\n$/, "") !== root) {
    throw new Error("CLI build is not in its expected checkout.");
  }
  const revision = git(root, "rev-parse", "--verify", "HEAD^{commit}").trim();
  if (!/^[0-9a-f]{40}$/.test(revision)) throw new Error("CLI build needs a full Git commit id.");
  if (/(?:^|\0)[Sa-z] /.test(git(root, "ls-files", "-v", "-z"))) {
    throw new Error("CLI build cannot trust marked Git index entries.");
  }
  if (git(root, "status", "--porcelain=v1", "--untracked-files=all", "--ignore-submodules=none") !== "") {
    throw new Error("CLI build requires a clean checkout.");
  }
  // The source glob can emit ignored files too, unlike Git status.
  if (git(pkg, "ls-files", "--others", "--ignored", "--exclude-standard", "-z", "--", "src") !== "") {
    throw new Error("CLI build cannot use ignored files under src.");
  }
  if (/(?:^|\0)120000 /.test(git(pkg, "ls-files", "--stage", "-z", "--", "src"))) {
    throw new Error("CLI build cannot use symlinks under src.");
  }
  checkTracked(revision);
  const version = readVersion(() => readFileSync(manifest, "utf8"));
  const committed = git(root, "show", `${revision}:${relative(root, manifest).replaceAll("\\", "/")}`);
  if (readVersion(() => committed) !== version) throw new Error("CLI package version differs from its Git commit.");

  return { _tag: "packaged", revision, version } as const;
};

// What `pnpm build` in this package runs: one ES module and one type file per source file, tests left out.
export default defineConfig({
  root: pkg,
  lib: [{ format: "esm", bundle: false, dts: true, syntax: "es2023" }],
  source: {
    define: { "import.meta.kalfaCliBuild": JSON.stringify(capture()) },
    entry: {
      index: ["./src/**/*.ts", "!./src/**/*.test.ts", "!./src/**/*Test.ts", "!./src/**/*.test-support.ts"],
    },
    tsconfigPath: "./tsconfig.build.json",
  },
  output: { target: "node" },
});
