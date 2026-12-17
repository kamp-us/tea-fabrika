import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import picomatch from "picomatch/posix.js";
import { expect, it } from "vitest";
import { parse } from "yaml";

/** Case-sensitive like CI's Linux: `node:path`'s `matchesGlob` ignores case on a Mac. */
const matchesGlob = (path: string, glob: string): boolean => picomatch(glob)(path);

// Today's CI, serving both versions. Repo laws over ticket 3505's move: a package that falls out of the root workspace
// stops being installed, tested and type-checked with no error (W1), and fabrikalfa's records check is the turbo task
// that keeps checking the branch's own records code (W3). Each plant was run once on a scratch copy and undone, and is
// named in the commit body. N1 and N3: the root names no workspace package, by any spec, and turbo's global hash holds
// no internal package and no config file (ticket 3658). `pnpm kalfa` runs fabrikalfa/app's own copy of the command.

const repo = join(import.meta.dirname, "..", "..");

const tracked = execFileSync("git", ["ls-files", "-z"], {
  cwd: repo,
  encoding: "utf8",
  maxBuffer: 64 * 1024 * 1024,
})
  .split("\0")
  .filter((path) => path !== "");

const text = (file: string): string => readFileSync(join(repo, file), "utf8");

/** A parsed JSON file's top-level object. */
const fields = (file: string): Readonly<Record<string, unknown>> => {
  // JSON with whole-line `//` comments, as a turbo.json is written here.
  const value: unknown = JSON.parse(
    text(file)
      .split("\n")
      .filter((line) => !/^\s*\/\//.test(line))
      .join("\n"),
  );

  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${file} is not an object`);
  }

  return Object.fromEntries(Object.entries(value));
};

/** A field that is a map of strings, as `scripts` and `devDependencies` are. */
const strings = (
  holder: Readonly<Record<string, unknown>>,
  key: string,
): Readonly<Record<string, string>> => {
  const value = holder[key];

  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(value).flatMap(([name, item]) =>
      typeof item === "string" ? [[name, item]] : [],
    ),
  );
};

/** The globs of the root workspace file's `packages`. */
const workspaceGlobs = (): ReadonlyArray<string> => {
  const document: unknown = parse(text("pnpm-workspace.yaml"));
  const list =
    typeof document === "object" && document !== null && "packages" in document
      ? document.packages
      : [];

  return Array.isArray(list) ? list.filter((glob): glob is string => typeof glob === "string") : [];
};

/** Whether pnpm counts the folder a package of the workspace: it matches a glob and no negation. */
const inWorkspace = (folder: string, globs: ReadonlyArray<string>): boolean =>
  globs.some((glob) => !glob.startsWith("!") && matchesGlob(folder, glob)) &&
  !globs.some((glob) => glob.startsWith("!") && matchesGlob(folder, glob.slice(1)));

it("every tracked package.json outside frozen/ and any fixtures/ folder is a package of the root workspace", () => {
  const globs = workspaceGlobs();
  const packages = tracked
    .filter(
      (path) =>
        path.endsWith("package.json") &&
        (path === "package.json" || path.endsWith("/package.json")),
    )
    .filter((path) => !path.startsWith("frozen/") && !path.split("/").includes("fixtures"))
    .map((path) => path.slice(0, -"package.json".length).replace(/\/$/, ""))
    .filter((folder) => folder !== "");

  expect(packages.length, "the tree holds packages to check").toBeGreaterThan(10);
  expect(
    packages.filter((folder) => !inWorkspace(folder, globs)),
    "each package folder no pnpm-workspace.yaml glob reaches",
  ).toEqual([]);
});

const app = "fabrikalfa/app";

it("the records checks run from fabrikalfa's own package: the root task runs its two turbo tasks, uncached, on the workspace's records", () => {
  const root = strings(fields("package.json"), "scripts");
  const words = (root["lint:records"] ?? "").split(/\s+/);
  const own = fields(`${app}/package.json`);
  const scripts = strings(own, "scripts");
  const dev = strings(own, "devDependencies");
  const turbo = fields(`${app}/turbo.json`);
  const tasks = typeof turbo["tasks"] === "object" && turbo["tasks"] !== null ? turbo["tasks"] : {};

  expect(words.slice(0, 2), "the root script starts turbo").toEqual(["turbo", "run"]);
  expect(words, "it runs both tasks for the app alone").toEqual(
    expect.arrayContaining(["lint:records", "lint:runbooks", "--filter=@kampus/fabrikalfa"]),
  );
  expect(scripts["lint:records"]).toBe("kalfa records check");
  expect(scripts["lint:runbooks"]).toBe("kalfa records check runbook");
  expect(
    dev["@kalfa/cli"],
    "the cli, which finds records among the package's dependencies",
  ).toMatch(/^workspace:/);
  expect(dev["@kalfa/records"], "the workspace's own records").toMatch(/^workspace:/);
  expect(
    ["lint:records", "lint:runbooks"].map(
      (name) => Object.entries(tasks).find(([key]) => key === name)?.[1],
    ),
    "turbo does not cache either task, since each reads files no package owns",
  ).toEqual([{ cache: false }, { cache: false }]);
});

/** The sections of a manifest where a dependency is named. */
const sections = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];

/** The names of the root workspace's packages, as their package.json files give them. */
const workspaceNames = (): ReadonlySet<string> => {
  const globs = workspaceGlobs();

  return new Set(
    tracked
      .filter((path) => path.endsWith("/package.json"))
      .filter((path) => inWorkspace(path.slice(0, -"/package.json".length), globs))
      .map((path) => fields(path)["name"])
      .filter((name): name is string => typeof name === "string"),
  );
};

it("N1: the root package.json names no workspace package, by any spec, and no dependency by a workspace, link, file or portal spec", () => {
  const root = fields("package.json");
  const named = sections.flatMap((section) => Object.entries(strings(root, section)));
  const workspace = workspaceNames();

  expect(named.length, "the root names dependencies").toBeGreaterThan(5);
  expect(workspace.size, "the workspace holds packages").toBeGreaterThan(10);
  expect(
    named.filter(
      ([name, spec]) => workspace.has(name) || /^(workspace|link|file|portal):/.test(spec),
    ),
    "each root dependency that is a package of this workspace or a folder of this repo",
  ).toEqual([]);
});

it("N3: turbo's global hash holds no internal package of the root and no file but .gitattributes", () => {
  const dry = spawnSync(
    process.execPath,
    [join(repo, "node_modules/turbo/bin/turbo"), "run", "test", "typecheck", "--dry=json"],
    {
      cwd: repo,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      env: { ...process.env, TURBO_TELEMETRY_DISABLED: "1" },
    },
  );

  expect(dry.status, dry.stderr).toBe(0);
  const run: unknown = JSON.parse(dry.stdout);
  const inputs =
    typeof run === "object" && run !== null && "globalCacheInputs" in run
      ? run.globalCacheInputs
      : undefined;

  expect(inputs).toMatchObject({ hashOfInternalDependencies: "" });
  // A shared config lives in a package that names it, so its edit reruns that package's dependents, not every task.
  const files =
    typeof inputs === "object" && inputs !== null && "files" in inputs ? inputs.files : undefined;

  expect(Object.keys(typeof files === "object" && files !== null ? files : {})).toEqual([
    ".gitattributes",
  ]);
}, 60_000);

it("L3: a package outside frozen/ and fixtures/ is named @kalfa/ exactly when its folder is under kalfa/", () => {
  // Plant: leave records in fabrikalfa/ (its name is @kalfa/records), or rename a kalfa/ package @kampus/....
  const packages = tracked
    .filter((path) => path.endsWith("/package.json"))
    .filter((path) => !path.startsWith("frozen/") && !path.split("/").includes("fixtures"))
    .map((path) => ({
      folder: path.slice(0, -"/package.json".length),
      name: fields(path)["name"],
    }));

  expect(packages.length, "the tree holds packages to check").toBeGreaterThan(10);
  expect(
    packages.filter(
      ({ folder, name }) =>
        folder.startsWith("kalfa/") !== (typeof name === "string" && name.startsWith("@kalfa/")),
    ),
  ).toEqual([]);
});
