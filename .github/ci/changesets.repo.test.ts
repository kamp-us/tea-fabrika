import { spawnSync } from "node:child_process";
import {
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, matchesGlob, relative } from "node:path";

import { Schema } from "effect";
import { afterAll, expect, it } from "vitest";
import { parse } from "yaml";

// Today's tooling. Covers Changesets under this repo's real `.changeset/config.json` (ticket 3198): which packages a
// release note can version (C1), which changes need a note (C2), which notes and trees every command refuses (C3), the
// real repo's notes and packages (C4), and that every package `changeset publish` and pkg.pr.new would publish is a
// kalfa package (C5). Each case writes a small workspace to a temp folder with a copy of the real config, commits it on
// `main`, applies the case's change on a branch and runs the installed CLI on it. No generated inputs: each case spawns
// git and the CLI (about a second), and the classes below are the whole set of things the config decides, so a
// generator would draw the same classes with slower runs. Each plant was run once and undone, and is named in the commit
// body.

const repo = join(import.meta.dirname, "..", "..");

const CLI = createRequire(join(repo, "package.json")).resolve("@changesets/cli/bin.js");

const temp = realpathSync(mkdtempSync(join(tmpdir(), "t3198-changesets-")));

afterAll(() => rmSync(temp, { recursive: true, force: true }));

// No global or system git config reaches the toy repos: a laptop's signing or hooks would change what a commit does.
const emptyConfig = join(temp, "gitconfig");

writeFileSync(emptyConfig, "");

const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: emptyConfig,
  GIT_CONFIG_NOSYSTEM: "1",
  NO_COLOR: "1",
};

/** Files by path in a toy workspace; `null` deletes the file. */
type Files = Readonly<Record<string, string | null>>;

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

const note = (releases: Readonly<Record<string, "patch" | "minor" | "major">>) =>
  `---\n${Object.entries(releases)
    .map(([name, bump]) => `"${name}": ${bump}`)
    .join("\n")}\n---\n\nA change.\n`;

/** One toy package: its manifest, one source file and one doc. */
const pkg = (folder: string, manifest: Readonly<Record<string, unknown>>): Files => ({
  [`kalfa/${folder}/package.json`]: json({ version: "1.0.0", ...manifest }),
  [`kalfa/${folder}/src/index.ts`]: "export const one = 1;\n",
  [`kalfa/${folder}/docs/index.md`]: "# Docs\n",
});

// The toy workspace every case starts from: one published package, one private package, and one private package that
// depends on the published one at run time, with the real config read when a case starts.
const base = (): Files => ({
  "package.json": json({ name: "toy", private: true }),
  "pnpm-workspace.yaml": "packages:\n  - kalfa/*\n",
  ".changeset/config.json": readFileSync(join(repo, ".changeset/config.json"), "utf8"),
  ...pkg("pub", { name: "@toy/pub" }),
  ...pkg("priv", { name: "@toy/priv", private: true }),
  ...pkg("priv-dep", {
    name: "@toy/priv-dep",
    private: true,
    dependencies: { "@toy/pub": "workspace:*" },
  }),
});

const PUBLISHED = new Set(["@toy/pub", "@toy/pub-needs", "@toy/pub-peer"]);

const write = (root: string, files: Files) => {
  for (const [path, content] of Object.entries(files)) {
    if (content === null) {
      rmSync(join(root, path));
    } else {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
  }
};

const git = (cwd: string, ...args: string[]) => {
  const done = spawnSync(
    "git",
    ["-c", "user.name=t3198", "-c", "user.email=t3198@example.invalid", ...args],
    {
      cwd,
      env,
      encoding: "utf8",
    },
  );

  expect(done.status, `git ${args.join(" ")}: ${done.stderr}`).toBe(0);
};

let made = 0;

/** A git repo whose `main` holds `base`, checked out on a branch that adds `change` in one commit. */
const workspace = (start: Files, change: Files) => {
  made += 1;
  const root = join(temp, `case-${made}`);

  mkdirSync(root);
  write(root, start);
  git(root, "init", "--quiet", "--initial-branch=main");
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "--no-verify", "--message=base");
  git(root, "switch", "--quiet", "--create", "change");
  write(root, change);
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "--no-verify", "--allow-empty", "--message=change");

  return root;
};

/** The installed Changesets CLI, run in `root`. */
const changeset = (root: string, ...args: string[]) => {
  const done = spawnSync(process.execPath, [CLI, ...args], { cwd: root, env, encoding: "utf8" });

  return { status: done.status, output: `${done.stdout}\n${done.stderr}` };
};

const ReleasePlan = Schema.Struct({
  releases: Schema.Array(Schema.Struct({ name: Schema.String, type: Schema.String })),
});

/** What `status --output` plans: the name of each package released with a bump other than `none`. */
const released = (root: string): string[] => {
  const done = changeset(root, "status", "--output=plan.json");

  expect(done.status, done.output).toBe(0);
  const plan = Schema.decodeUnknownSync(Schema.fromJsonString(ReleasePlan))(
    readFileSync(join(root, "plan.json"), "utf8"),
  );

  return plan.releases
    .filter((release) => release.type !== "none")
    .map((release) => release.name)
    .toSorted();
};

it.each([
  // (p) A note naming a published package: it is released.
  {
    label: "p",
    change: { ".changeset/p.md": note({ "@toy/pub": "minor" }) },
    expected: ["@toy/pub"],
  },
  // (q) A note naming a private package: it passes the workspace check and reaches the skip rule.
  { label: "q", change: { ".changeset/q.md": note({ "@toy/priv": "minor" }) }, expected: [] },
  // (r) A note naming a published package a private package depends on: the dependent is skipped too.
  {
    label: "r",
    change: { ".changeset/r.md": note({ "@toy/pub": "patch" }) },
    expected: ["@toy/pub"],
  },
])(
  "C1: status releases only published packages, never a private one ($label)",
  ({ change, expected }) => {
    // Plant: set `privatePackages` to `{ "version": true }`: (q) releases @toy/priv and (r) bumps @toy/priv-dep.
    const root = workspace(base(), change);
    const names = released(root);

    expect(names).toEqual(expected);
    expect(names.every((name) => PUBLISHED.has(name))).toBe(true);
  },
);

it.each([
  // (u) A published package's source, no note: needs one.
  { label: "u", base: {}, change: { "kalfa/pub/src/X.ts": "export const x = 1;\n" }, exit: 1 },
  // (v) A published package's test file alone, no note: the negated pattern lets it pass.
  { label: "v", base: {}, change: { "kalfa/pub/src/X.test.ts": "export {};\n" }, exit: 0 },
  // (w) The version pull request's shape: a version bumped, a changelog written, the note it used deleted.
  {
    label: "w",
    base: { ".changeset/used.md": note({ "@toy/pub": "minor" }) },
    change: {
      "kalfa/pub/package.json": json({ name: "@toy/pub", version: "1.1.0" }),
      "kalfa/pub/CHANGELOG.md": "# @toy/pub\n\n## 1.1.0\n\n- A change.\n",
      ".changeset/used.md": null,
    },
    exit: 0,
  },
  // (x) A published package's source with a note for it.
  {
    label: "x",
    base: {},
    change: {
      "kalfa/pub/src/X.ts": "export const x = 1;\n",
      ".changeset/x.md": note({ "@toy/pub": "patch" }),
    },
    exit: 0,
  },
  // (y) A private package's source, no note: a private package is never versioned, so it needs none.
  { label: "y", base: {}, change: { "kalfa/priv/src/X.ts": "export const x = 1;\n" }, exit: 0 },
  // (z) A published package's docs, no note: docs ship, so they need one.
  { label: "z", base: {}, change: { "kalfa/pub/docs/index.md": "# Docs, changed\n" }, exit: 1 },
  // (README) A published package's README, no note: it ships, so it needs one.
  { label: "README", base: {}, change: { "kalfa/pub/README.md": "# Pub\n" }, exit: 1 },
  // (tsdown) A published package's build config, no note: it changes what ships, so it needs one.
  {
    label: "tsdown",
    base: {},
    change: { "kalfa/pub/tsdown.config.ts": "export default {};\n" },
    exit: 1,
  },
  // (support) A published package's test support file alone, no note: the negated pattern lets it pass.
  {
    label: "support",
    base: {},
    change: { "kalfa/pub/src/X.test-support.ts": "export {};\n" },
    exit: 0,
  },
])(
  "C2: status --since=main asks for a note only when a published package's shipped files change ($label)",
  (row) => {
    // Plant: delete `changedFilePatterns` ((v) and (w) exit 1), add "package.json" to it ((w) exits 1), or drop
    // "docs/**" ((z) exits 0), "README.md" (README exits 0), "tsdown.config.ts" (tsdown exits 0) or
    // "!**/*.test-support.ts" (support exits 1).
    const root = workspace({ ...base(), ...row.base }, row.change);
    const done = changeset(root, "status", "--since=main");

    expect(done.status, done.output).toBe(row.exit);
  },
);

it.each([
  // (s) A published package that needs a private package at run time: the config's tree check refuses it.
  {
    label: "s",
    change: {
      ...pkg("pub-needs", { name: "@toy/pub-needs", dependencies: { "@toy/priv": "workspace:*" } }),
      ".changeset/s.md": note({ "@toy/pub-needs": "minor" }),
    },
    names: ["@toy/pub-needs", "@toy/priv"],
  },
  // (s2) A published package that asks for a private package as a peer: the same tree check refuses it.
  {
    label: "s2",
    change: {
      ...pkg("pub-peer", {
        name: "@toy/pub-peer",
        peerDependencies: { "@toy/priv": "workspace:*" },
      }),
      ".changeset/s2.md": note({ "@toy/pub-peer": "minor" }),
    },
    names: ["@toy/pub-peer", "@toy/priv"],
  },
  // (s3) The (s) tree already on main, and a change with no release note and no package file: the refusal holds on
  // every pull request, not only one that adds a note or touches the package.
  {
    label: "s3",
    base: pkg("pub-needs", {
      name: "@toy/pub-needs",
      dependencies: { "@toy/priv": "workspace:*" },
    }),
    change: {},
    names: ["@toy/pub-needs", "@toy/priv"],
  },
  // (m) One note naming a published and a private package.
  {
    label: "m",
    change: { ".changeset/m.md": note({ "@toy/pub": "minor", "@toy/priv": "minor" }) },
    names: [],
  },
  // (n) A note naming a package not in the workspace.
  {
    label: "n",
    change: { ".changeset/n.md": note({ "@toy/nowhere": "minor" }) },
    names: ["@toy/nowhere"],
  },
])(
  "C3: status, status --since=main and version refuse the tree or note and change no version ($label)",
  (row) => {
    // Plant: set `privatePackages` to `{ "version": true }`: (s), (s2) and (s3) pass. (m) and (n) are Changesets' own guards with no
    // plant in our config; they pin that a bump of the tool keeps them.
    const root = workspace({ ...base(), ...("base" in row ? row.base : {}) }, row.change);
    const manifests = () =>
      globSync("kalfa/*/package.json", { cwd: root }).map((path) =>
        readFileSync(join(root, path), "utf8"),
      );
    const before = manifests();

    // `status --since=<base>` is how CI's release job runs it.
    for (const command of [["status"], ["status", "--since=main"], ["version"]]) {
      const done = changeset(root, ...command);

      expect(done.status, `${command.join(" ")}: ${done.output}`).toBe(1);
      for (const name of row.names) {
        expect(done.output, `${command.join(" ")} names ${name}`).toContain(name);
      }
    }
    expect(manifests()).toEqual(before);
  },
);

const Listed = Schema.Array(
  Schema.Struct({
    name: Schema.String,
    path: Schema.String,
    private: Schema.optional(Schema.Boolean),
  }),
);

/** Every workspace package, as pnpm reads the workspace. */
const listed = () => {
  const done = spawnSync("pnpm", ["-r", "ls", "--depth", "-1", "--json"], {
    cwd: repo,
    encoding: "utf8",
  });

  expect(done.status, done.stderr).toBe(0);

  return Schema.decodeUnknownSync(Schema.fromJsonString(Listed))(done.stdout);
};

it("C4: under the real config, the real notes plan releases of published kalfa packages alone", () => {
  // Plant: add `"@kalfa/codehost": minor` to the diagnostics note (a mixed note, exit 1), set `privatePackages` to
  // `{ "version": true }`, or narrow `published` to packages under kalfa/ alone (P4: the records note is named; a note for a private package is
  // held untouched, so naming one is no plant).
  const packages = listed();
  const files: Record<string, string> = {
    "pnpm-workspace.yaml": readFileSync(join(repo, "pnpm-workspace.yaml"), "utf8"),
  };

  for (const { path } of packages) {
    const manifest = join(relative(repo, path), "package.json");

    files[manifest] = readFileSync(join(repo, manifest), "utf8");
  }
  for (const path of globSync(".changeset/*.{md,json}", { cwd: repo })) {
    files[path] = readFileSync(join(repo, path), "utf8");
  }

  const root = workspace(files, {});
  const published = new Set(packages.filter((entry) => !entry.private).map((entry) => entry.name));
  const names = released(root);

  expect(names.filter((name) => !published.has(name))).toEqual([]);
});

// The globs a workflow file names, read from the file: publish.yaml's push paths, and the folders the one pkg-pr-new
// step packs. The law below holds no list of its own.
const publishPaths = (): readonly string[] => {
  const workflow = parse(readFileSync(join(repo, ".github/workflows/publish.yaml"), "utf8"));

  return Schema.decodeUnknownSync(Schema.Array(Schema.String))(workflow.on.push.paths);
};

const packedFolders = (): readonly string[] => {
  const workflow = parse(readFileSync(join(repo, ".github/workflows/check.yaml"), "utf8"));
  const steps: ReadonlyArray<{ readonly run?: string }> = workflow.jobs.release.steps;
  const run = steps.find((step) => step.run?.includes("pkg-pr-new"))?.run ?? "";

  return [...run.matchAll(/'\.\/([^']+)'/g)].map(([, glob = ""]) => glob);
};

it("C5: every workspace package that is not private is named by publish.yaml's paths and by pkg-pr-new's folders", () => {
  // Plant: drop `private` from fabrikalfa/app/package.json (it is named by neither workflow), or drop a glob that
  // names a published package. (P3)
  const published = listed()
    .filter((entry) => !entry.private)
    .map((entry) => relative(repo, entry.path));
  const paths = publishPaths();
  const folders = packedFolders();

  expect(published.length).toBeGreaterThan(0);
  expect(
    published.filter(
      (folder) => !paths.some((glob) => matchesGlob(`${folder}/package.json`, glob)),
    ),
  ).toEqual([]);
  expect(published.filter((folder) => !folders.some((glob) => matchesGlob(folder, glob)))).toEqual(
    [],
  );
});

it("L1: every published package's repository.directory is its folder, and its homepage is that folder's readme", () => {
  // Plant: leave a published package's `repository.directory` or `homepage` at a folder it no longer lives in.
  const published = listed()
    .filter((entry) => !entry.private)
    .map((entry) => relative(repo, entry.path));
  const Links = Schema.Struct({
    repository: Schema.Struct({ directory: Schema.String }),
    homepage: Schema.String,
  });
  const links = published.map((folder) => ({
    folder,
    ...Schema.decodeUnknownSync(Schema.fromJsonString(Links))(
      readFileSync(join(repo, folder, "package.json"), "utf8"),
    ),
  }));

  expect(published.length).toBeGreaterThan(0);
  expect(
    links.filter(
      ({ folder, repository, homepage }) =>
        repository.directory !== folder ||
        homepage !== `https://github.com/kamp-us/tea-fabrika/tree/main/${folder}#readme`,
    ),
  ).toEqual([]);
});

it("L2: every glob of publish.yaml's paths and pkg-pr-new's folders reaches a published package", () => {
  // Plant: keep `fabrikalfa/*/package.json` in publish.yaml's `paths` or `'./fabrikalfa/*'` in check.yaml's pkg-pr-new
  // step once only the private app sits under fabrikalfa/.
  const published = listed()
    .filter((entry) => !entry.private)
    .map((entry) => relative(repo, entry.path));

  expect(published.length).toBeGreaterThan(0);
  expect(
    publishPaths().filter(
      (glob) => !published.some((folder) => matchesGlob(`${folder}/package.json`, glob)),
    ),
  ).toEqual([]);
  expect(
    packedFolders().filter((glob) => !published.some((folder) => matchesGlob(folder, glob))),
  ).toEqual([]);
});
