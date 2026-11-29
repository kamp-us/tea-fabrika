import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import * as fc from "fast-check";
import { expect, it } from "vitest";
import { createVitest } from "vitest/node";
import { parseAllDocuments, stringify } from "yaml";
import { changedFiles, narrow, type Repository } from "./vitest.changed.ts";
import { testConfig } from "./vitest.config.ts";

// Today's CI and the laptop, both versions. Covers vitest.changed.ts, which hands Vitest's
// `--changed` git's changed files with each lockfile, tsconfig and package.json it can tie to
// packages swapped for those packages' tests. "Selects all" means the list comes back as it went
// in, so its rerun trigger fires (vitest.config.ts). Workspaces are generated: packages that link
// to earlier ones, outside packages that depend on earlier ones, and one test file per package.
// Each plant was run once on vitest.changed.ts and restored; each turned its law red.
const ROOT = fileURLToPath(new URL("./", import.meta.url));
const options = { seed: 119120, numRuns: 100 };

/** A generated workspace: each package's links and outside dependencies, and each outside one's own. */
type Shape = {
  readonly links: readonly (readonly number[])[];
  readonly direct: readonly (readonly number[])[];
  readonly nested: readonly number[];
  readonly root: readonly number[];
};

const below = (i: number) => (i === 0 ? fc.constant([]) : fc.uniqueArray(fc.nat({ max: i - 1 }), { maxLength: i }));

const shapes = fc
  .record({ packages: fc.integer({ min: 1, max: 6 }), outside: fc.integer({ min: 1, max: 6 }) })
  .chain(({ packages, outside }) =>
    fc.record({
      links: fc.tuple(...Array.from({ length: packages }, (_, i) => below(i))),
      direct: fc.tuple(...Array.from({ length: packages }, () => fc.uniqueArray(fc.nat({ max: outside - 1 })))),
      nested: fc.tuple(...Array.from({ length: outside }, (_, k) => below(k))),
      root: fc.uniqueArray(fc.nat({ max: packages - 1 })),
    }),
  );

const dirOf = (i: number) => `packages/p${i}`;
const testOf = (dir: string) => (dir === "." ? "scripts/root.test.ts" : `${dir}/src/a.test.ts`);

/** Mutable copies of a lockfile's two documents, pnpm's own first, as pnpm 12 writes them. */
type Docs = { env: Record<string, any>; main: Record<string, any> };

const lockOf = (shape: Shape): Docs => {
  const importers: Record<string, any> = {
    ".": {
      devDependencies: Object.fromEntries(
        shape.root.map((j) => [`@w/p${j}`, { specifier: "workspace:*", version: `link:${dirOf(j)}` }]),
      ),
    },
  };
  // A package nothing links to, which holds the tests that read files as text.
  importers["tools"] = {};
  shape.links.forEach((links, i) => {
    importers[dirOf(i)] = {
      dependencies: Object.fromEntries([
        ...links.map((j) => [`@w/p${j}`, { specifier: "workspace:*", version: `link:../p${j}` }]),
        ...(shape.direct[i] ?? []).map((k) => [`e${k}`, { specifier: "catalog:", version: "1.0.0" }]),
      ]),
    };
  });
  const packages: Record<string, any> = {};
  const snapshots: Record<string, any> = {};
  shape.nested.forEach((deps, k) => {
    packages[`e${k}@1.0.0`] = { resolution: { integrity: `sha512-${k}` } };
    snapshots[`e${k}@1.0.0`] =
      deps.length === 0 ? {} : { dependencies: Object.fromEntries(deps.map((j) => [`e${j}`, "1.0.0"])) };
  });
  return {
    env: {
      lockfileVersion: "9.0",
      importers: { ".": { packageManagerDependencies: { pnpm: { specifier: "12.16.1", version: "12.16.1" } } } },
    },
    main: {
      lockfileVersion: "9.0",
      settings: { autoInstallPeers: true, excludeLinksFromLockfile: false },
      catalogs: {
        default: Object.fromEntries(shape.nested.map((_, k) => [`e${k}`, { specifier: "1.0.0", version: "1.0.0" }])),
      },
      overrides: {},
      patchedDependencies: {},
      importers,
      packages,
      snapshots,
    },
  };
};

const textOf = (docs: Docs) => `---\n${stringify(docs.env)}\n---\n${stringify(docs.main)}`;
const copy = (docs: Docs): Docs => structuredClone(docs);

/** Every package's and the root's test file and one source file, each test empty unless given text. */
const filesOf = (shape: Shape) => [
  "scripts/root.test.ts",
  ...shape.links.flatMap((_, i) => [testOf(dirOf(i)), `${dirOf(i)}/src/a.ts`]),
];

const repoOf = (
  before: Record<string, string | undefined>,
  now: Record<string, string | undefined>,
  files: readonly string[],
): Repository => ({
  before: (path) => before[path],
  now: (path) => (Object.hasOwn(now, path) ? now[path] : before[path]),
  files,
});

/** The model's answer: the packages that link, directly or not, to one of `start`, and `start`. */
const dependents = (shape: Shape, start: readonly string[]): Set<string> => {
  const reached = new Set(start);

  for (let grew = true; grew;) {
    grew = false;
    const links: [string, readonly number[]][] = [
      [".", shape.root],
      ...shape.links.map((l, i): [string, readonly number[]] => [dirOf(i), l]),
    ];

    for (const [dir, targets] of links) {
      if (!reached.has(dir) && targets.some((j) => reached.has(dirOf(j)))) {
        reached.add(dir);
        grew = true;
      }
    }
  }

  return reached;
};

/** The model's outside packages a package resolves, transitive ones included. */
const resolves = (shape: Shape, i: number): Set<number> => {
  const seen = new Set<number>();
  const todo = [...(shape.direct[i] ?? [])];

  for (let k = todo.pop(); k !== undefined; k = todo.pop()) {
    if (!seen.has(k)) {
      seen.add(k);
      todo.push(...(shape.nested[k] ?? []));
    }
  }

  return seen;
};

const selected = (dirs: Iterable<string>) => [...dirs].map(testOf).toSorted();

it("L1 a lockfile change to one package's dependency selects that package's tests and its dependents'", () => {
  // Plants, each run once: `closure` follows only direct dependencies (red on a transitive change);
  // `spread` adds no package that links to a reached one (red); `lockReach` also adds every
  // importer (red).
  fc.assert(
    fc.property(shapes, fc.boolean(), fc.nat(), fc.nat(), (shape, transitive, pickPackage, pickOutside) => {
      const before = lockOf(shape);
      const now = copy(before);
      let changed: string[];

      if (transitive) {
        // A resolved package changes under every package that reaches it: a new integrity.
        const used = shape.nested
          .map((_, k) => k)
          .filter((k) => shape.direct.some((_, i) => resolves(shape, i).has(k)));
        fc.pre(used.length > 0);
        const k = used[pickOutside % used.length]!;
        now.main["packages"][`e${k}@1.0.0`].resolution.integrity = "sha512-changed";
        changed = shape.direct.flatMap((_, i) => (resolves(shape, i).has(k) ? [dirOf(i)] : []));
      } else {
        // One package moves one direct dependency to a new version.
        const owners = shape.direct.flatMap((deps, i) => (deps.length > 0 ? [i] : []));
        fc.pre(owners.length > 0);
        const i = owners[pickPackage % owners.length]!;
        const k = shape.direct[i]![pickOutside % shape.direct[i]!.length]!;
        now.main["importers"][dirOf(i)].dependencies[`e${k}`].version = "1.0.1";
        now.main["packages"][`e${k}@1.0.1`] = { resolution: { integrity: "sha512-new" } };
        now.main["snapshots"][`e${k}@1.0.1`] = before.main["snapshots"][`e${k}@1.0.0`];
        changed = [dirOf(i)];
      }

      const repo = repoOf({ "pnpm-lock.yaml": textOf(before) }, { "pnpm-lock.yaml": textOf(now) }, filesOf(shape));
      const out = narrow(["pnpm-lock.yaml", "docs/x.md"], repo);
      expect(out.toSorted()).toEqual(["docs/x.md", ...selected(dependents(shape, changed))].toSorted());
    }),
    options,
  );
});

it("L2 a lockfile change outside the importers and their packages selects all", () => {
  // `catalogs`, `overrides`, `patchedDependencies`, `settings`, pnpm's own document, and a package
  // no importer resolves. Plants, each run once: drop the `rest` comparison (red on catalogs);
  // drop the `earlier` comparison (red on pnpm's document); drop the unreached-package check (red).
  fc.assert(
    fc.property(
      shapes,
      fc.constantFrom("catalogs", "overrides", "patchedDependencies", "settings", "pnpm", "unreached"),
      (shape, part) => {
        const before = lockOf(shape);
        const now = copy(before);

        if (part === "catalogs") {
          now.main["catalogs"].default.e0 = { specifier: "2.0.0", version: "2.0.0" };
        } else if (part === "overrides") {
          now.main["overrides"] = { e0: "2.0.0" };
        } else if (part === "patchedDependencies") {
          now.main["patchedDependencies"] = { "e0@1.0.0": "patches/e0@1.0.0.patch" };
        } else if (part === "settings") {
          now.main["settings"].autoInstallPeers = false;
        } else if (part === "pnpm") {
          now.env["importers"]["."].packageManagerDependencies.pnpm = { specifier: "12.17.0", version: "12.17.0" };
        } else {
          now.main["packages"]["stray@1.0.0"] = { resolution: { integrity: "sha512-stray" } };
          now.main["snapshots"]["stray@1.0.0"] = {};
        }

        const repo = repoOf({ "pnpm-lock.yaml": textOf(before) }, { "pnpm-lock.yaml": textOf(now) }, filesOf(shape));
        expect(narrow(["pnpm-lock.yaml", "docs/x.md"], repo)).toEqual(["pnpm-lock.yaml", "docs/x.md"]);
      },
    ),
    options,
  );
});

it("L3 a lockfile change whose start cannot be read or parsed selects all", () => {
  // Plant, run once: `lockReach` returns no package when the start is missing (red).
  fc.assert(
    fc.property(
      shapes,
      fc.constantFrom<string | undefined>(
        undefined,
        "",
        "importers: [\n",
        "lockfileVersion: '6.0'\nimporters: {}\n",
        "- a\n- b\n",
      ),
      fc.boolean(),
      (shape, start, rootChange) => {
        const now = lockOf(shape);
        const repo = repoOf({ "pnpm-lock.yaml": start }, { "pnpm-lock.yaml": textOf(now) }, filesOf(shape));
        const changed = rootChange ? ["pnpm-lock.yaml"] : ["pnpm-lock.yaml", `${dirOf(0)}/tsconfig.json`];
        expect(narrow(changed, repo)).toEqual(changed);
      },
    ),
    options,
  );
});

it("L4 the root's tsconfig, and one another package extends, select all; a package's own selects it and its dependents", () => {
  // Plants, each run once: treat a tsconfig outside every package as its own package (red on the
  // root's); skip the extends check (red on an extended one); `spread` adds no dependent (red);
  // the readers are the tests that name "tsconfig" (red on generic.test.ts).
  fc.assert(
    fc.property(
      shapes,
      fc.nat(),
      fc.constantFrom("root", "base", "outside", "extended", "own"),
      (shape, pick, kind) => {
        const i = pick % shape.links.length;
        const lock = textOf(lockOf(shape));
        const own = `${dirOf(i)}/tsconfig.json`;
        const other = shape.links.length > 1 ? dirOf((i + 1) % shape.links.length) : undefined;
        fc.pre(kind !== "extended" || other !== undefined);
        const path = {
          root: "tsconfig.json",
          base: "tsconfig.base.json",
          outside: "docs/tsconfig.json",
          extended: own,
          own,
        }[kind];
        const files = [
          ...filesOf(shape),
          "tsconfig.json",
          "tsconfig.base.json",
          own,
          ...(other === undefined ? [] : [`${other}/tsconfig.json`]),
          "tools/reads.test.ts",
          "tools/generic.test.ts",
        ];
        const extendsText = (target: string) =>
          `{\n  // the shared one\n  "extends": "${target}",\n  "include": ["src"]\n}\n`;
        const now: Record<string, string> = {
          "pnpm-lock.yaml": lock,
          "tsconfig.json": extendsText("./tsconfig.base.json"),
          [own]: extendsText("../../tsconfig.base.json"),
          // A test that names the changed file by its path reads it; one that names any tsconfig does not count.
          "tools/reads.test.ts": `readFileSync(join(ROOT, "${own}"))`,
          "tools/generic.test.ts": `readFileSync("tsconfig.json")`,
        };

        if (other !== undefined) {
          now[`${other}/tsconfig.json`] = extendsText(
            kind === "extended" ? `../p${i}/tsconfig` : "../../tsconfig.base.json",
          );
        }

        const out = narrow([path, "docs/x.md"], repoOf(now, {}, files));

        const expected =
          kind === "own"
            ? ["docs/x.md", "tools/reads.test.ts", ...selected(dependents(shape, [dirOf(i)]))].toSorted()
            : [path, "docs/x.md"].toSorted();
        expect(out.toSorted()).toEqual(expected);
      },
    ),
    options,
  );
});

it("L5 a package's own package.json selects it and its dependents; a root package.json change beyond scripts and dependencies selects all", () => {
  // A test that names the changed manifest by its path is selected, one that names package.json
  // only is not. Plants, each run once: `manifestReach` gives no package (red on a package's
  // own); `ROOT_KEYS` also holds `engines` (red on that key).
  fc.assert(
    fc.property(
      shapes,
      fc.nat(),
      fc.constantFrom("own", "engines", "type", "packageManager", "dependencies-alone"),
      (shape, pick, kind) => {
        const i = pick % shape.links.length;
        const lock = textOf(lockOf(shape));
        const manifest = {
          name: "root",
          type: "module",
          scripts: { lint: "oxlint" },
          engines: { node: "26.13.0" },
          packageManager: "pnpm@12.16.1",
          dependencies: { effect: "catalog:" },
        };
        const changedRoot = {
          engines: { ...manifest, engines: { node: "26.14.0" } },
          type: { ...manifest, type: "commonjs" },
          packageManager: { ...manifest, packageManager: "pnpm@12.17.0" },
          "dependencies-alone": { ...manifest, dependencies: { effect: "catalog:", yaml: "catalog:" } },
          own: manifest,
        }[kind];
        const path = kind === "own" ? `${dirOf(i)}/package.json` : "package.json";
        const repo = repoOf(
          { "pnpm-lock.yaml": lock, "package.json": JSON.stringify(manifest), [`${dirOf(i)}/package.json`]: "{}" },
          {
            "package.json": JSON.stringify(changedRoot),
            [`${dirOf(i)}/package.json`]: '{"exports":"./src/a.ts"}',
            "tools/reads.test.ts": `readFileSync("${dirOf(i)}/package.json")`,
            "tools/generic.test.ts": `writeFileSync("package.json", "{}")`,
          },
          [...filesOf(shape), "tools/reads.test.ts", "tools/generic.test.ts"],
        );
        const out = narrow([path], repo);

        expect(out.toSorted()).toEqual(
          kind === "own" ? ["tools/reads.test.ts", ...selected(dependents(shape, [dirOf(i)]))].toSorted() : [path],
        );
      },
    ),
    options,
  );
});

it("L6 a root package.json change to its scripts selects the tests that name a changed script or a script running one", () => {
  // A test that only names package.json, or names a script inside a longer word, is not selected.
  // Plants, each run once: skip the scripts that run a changed one (red); drop the check before a
  // script name (red on near.test.ts), or the one after it (red); add the tests that name package.json (red).
  fc.assert(
    fc.property(fc.constantFrom("drop", "edit", "add"), (change) => {
      const shape: Shape = { links: [[]], direct: [[]], nested: [[]], root: [] };
      const scripts = { lint: "pnpm -s lint:twin && oxlint", "lint:twin": "node twin.ts", other: "node other.ts" };
      const after =
        change === "drop"
          ? { lint: scripts.lint, other: scripts.other }
          : change === "edit"
            ? { ...scripts, "lint:twin": "node twin.ts --strict" }
            : { ...scripts, extra: "node extra.ts" };
      const files = [
        ...filesOf(shape),
        "a/twin.test.ts",
        "a/lint.test.ts",
        "a/manifest.test.ts",
        "a/other.test.ts",
        "a/near.test.ts",
        "a/extra.test.ts",
      ];
      const repo = repoOf(
        {
          "pnpm-lock.yaml": textOf(lockOf(shape)),
          "package.json": JSON.stringify({ scripts }),
          "a/twin.test.ts": 'spawnSync("pnpm", ["-s", "lint:twin"])',
          "a/lint.test.ts": "// `pnpm lint` refuses these lines",
          "a/manifest.test.ts": 'readFileSync("../package.json")',
          "a/other.test.ts": 'spawnSync("pnpm", ["other"])',
          "a/near.test.ts": "import { x } from 'node:fs/lint:twin'; prelint done; lint:twins",
          "a/extra.test.ts": "pnpm extra",
        },
        { "package.json": JSON.stringify({ scripts: after }) },
        files,
      );
      const expected = change === "add" ? ["a/extra.test.ts"] : ["a/lint.test.ts", "a/twin.test.ts"];
      expect(narrow(["package.json"], repo).toSorted()).toEqual(expected);
    }),
  );
});

it("scenario: L7 pull request 1275's file list selects only the readers of the files it changed, no package's tests", () => {
  // Pull request https://github.com/kamp-us/tea-fabrika/pull/1275 deletes packages/promises: its
  // importer, the root's link to it, its tsconfig and package.json, and the root's `promises` and
  // `trace:*` scripts. Both ends are built from the real lockfile and root package.json, before
  // 1275 merges or after: the end with those taken out, the start with them put back as 1275's
  // diff shows them. The law is about this list alone: 1275 edits vitest.shards.ts, which stays in
  // it and which Vitest selects every test for, since vitest.config.ts imports it. The table now
  // lives in vitest.shards.json, which selects only its readers (vitest.shards.test.ts, L20). Plants, each run
  // once: compare importer entries with their links to removed packages kept (red: the root's
  // entry changed, so all); a removed package's tsconfig reaches its dependents (red: the root's
  // test).
  const documents = parseAllDocuments(readFileSync(join(ROOT, "pnpm-lock.yaml"), "utf8"));

  if (!Array.isArray(documents)) {
    throw new Error("pnpm-lock.yaml holds no YAML document");
  }

  const [env, main] = documents.map((doc) => doc.toJS());
  const SCRIPTS = ["promises", "trace:up", "trace:down", "trace:wipe"];
  const end = structuredClone(main);
  delete end.importers["packages/promises"];
  delete end.importers["."].dependencies["@kampus/promises"];
  const start = structuredClone(end);
  start.importers["."].dependencies["@kampus/promises"] = {
    specifier: "workspace:*",
    version: "link:packages/promises",
  };
  start.importers["packages/promises"] = {
    dependencies: {
      effect: start.importers["."].dependencies.effect,
      "@effect/platform-node": start.importers["."].dependencies["@effect/platform-node"],
    },
    devDependencies: { "@types/node": start.importers["."].devDependencies["@types/node"] },
  };
  const endManifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));

  for (const name of SCRIPTS) {
    delete endManifest.scripts[name];
  }

  delete endManifest.dependencies["@kampus/promises"];
  const startManifest = structuredClone(endManifest);
  startManifest.scripts = {
    ...startManifest.scripts,
    promises: "node packages/promises/src/main.ts",
    "trace:up": "docker run -d --rm --name tsh-jaeger jaegertracing/jaeger:2.21.0",
    "trace:down": "docker stop tsh-jaeger",
    "trace:wipe": "docker volume rm tsh-jaeger-data",
  };
  startManifest.dependencies = { ...startManifest.dependencies, "@kampus/promises": "workspace:*" };
  const lockText = (doc: unknown) => `---\n${stringify(env)}\n---\n${stringify(doc)}`;
  const changed = [
    "README.md",
    "docs/guide/a-job-record-holds-its-trace.md",
    "docs/guide/five-steps-for-every-check.md",
    "jaeger/config.yaml",
    "jaeger/ui.json",
    "package.json",
    "packages/fabrika/src/shell/README.md",
    "packages/fabrika/src/shell/launch.ts",
    "packages/fabrika/src/shell/trace/otel.ts",
    "packages/pipeline/src/laws/promise-check.ts",
    "packages/promises/README.md",
    "packages/promises/package.json",
    "packages/promises/src/blocks.test.ts",
    "packages/promises/src/blocks.ts",
    "packages/promises/src/judge.test.ts",
    "packages/promises/src/judge.ts",
    "packages/promises/src/main.ts",
    "packages/promises/src/node.ts",
    "packages/promises/src/record.ts",
    "packages/promises/src/show.ts",
    "packages/promises/tsconfig.json",
    "pnpm-lock.yaml",
    "promises/review-form-for-another-head-never-counts.json",
    "promises/ship-ended-run-sends-nothing.json",
    "vitest.shards.ts",
  ];
  // A test that names the lockfile reads it, and one that names a removed script may run it. One
  // that names package.json only, and writes its own, is not selected.
  const readers = {
    "scripts/caps.test.ts": "pnpm-lock.yaml",
    "packages/pipeline/src/machine-make.test.ts": "the promises it keeps",
  };
  const texts = { ...readers, "oxlint-plugins/exact-versions.test.ts": 'join(root, "package.json")' };
  const plain = [
    "vitest.shards.test.ts",
    "next/packages/tuval/src/a.test.ts",
    "packages/pipeline/src/verdict.test.ts",
    ".agents/skills/lead/scripts/gc.test.ts",
  ];
  const repo = repoOf(
    { "pnpm-lock.yaml": lockText(start), "package.json": JSON.stringify(startManifest) },
    { "pnpm-lock.yaml": lockText(end), "package.json": JSON.stringify(endManifest), ...texts },
    [...changed.filter((path) => !path.startsWith("packages/promises/")), ...Object.keys(texts), ...plain],
  );
  const out = narrow(changed, repo);
  const triggers = [
    "package.json",
    "pnpm-lock.yaml",
    "packages/promises/package.json",
    "packages/promises/tsconfig.json",
  ];
  expect(out.toSorted()).toEqual(
    [...changed.filter((path) => !triggers.includes(path)), ...Object.keys(readers)].toSorted(),
  );
});

it("L8 a change to a script pnpm runs unnamed selects all, in the root's manifest or a package's", () => {
  // `pnpm install` runs each workspace project's install-time scripts, and pnpm 12's
  // `enablePrePostScripts`, true by default, runs `pre<name>` and `post<name>` around a script, so
  // no test names them. Plants, each run once: drop the unnamed check from the root's manifest
  // (red); from a package's own (red); `unnamed` knows only the listed names, not pre/post hooks
  // (red on a generated hook).
  const hook = fc
    .tuple(fc.constantFrom("pre", "post"), fc.stringMatching(/^[a-z][a-z:-]{0,8}$/))
    .map(([prefix, rest]) => `${prefix}${rest}`);
  const name = fc.oneof(
    fc.constantFrom(
      "preinstall",
      "install",
      "postinstall",
      "prepare",
      "pnpm:devPreinstall",
      "prepublishOnly",
      "prepack",
    ),
    hook,
  );
  fc.assert(
    fc.property(
      shapes,
      fc.nat(),
      name,
      fc.constantFrom("add", "edit", "drop"),
      fc.boolean(),
      (shape, pick, script, change, root) => {
        const i = pick % shape.links.length;
        const path = root ? "package.json" : `${dirOf(i)}/package.json`;
        const scripts = (body: string | undefined) => ({
          scripts: { lint: "oxlint", ...(body === undefined ? {} : { [script]: body }) },
        });
        const [start, end] =
          change === "add"
            ? [undefined, "node a.ts"]
            : change === "edit"
              ? ["effect-tsgo patch --typescript", "node b.ts"]
              : ["node a.ts", undefined];
        const repo = repoOf(
          { "pnpm-lock.yaml": textOf(lockOf(shape)), [path]: JSON.stringify(scripts(start)) },
          { [path]: JSON.stringify(scripts(end)) },
          filesOf(shape),
        );
        expect(narrow([path], repo)).toEqual([path]);
      },
    ),
    options,
  );
});

it("L9 the --changed provider throws on a call shape it does not know, before it reads git", async () => {
  // Vitest calls it as `{ root, changedSince, resolver }`, `changedSince` a commit or `true`.
  // A renamed or added field, or an empty or false `changedSince`, must fail the run: read as "no commit", a
  // clean checkout lists no file and Vitest runs no test. Plants, each run once: drop the shape
  // check (red: the call resolves); accept `changedSince: false` (red).
  const field = fc
    .stringMatching(/^[a-zA-Z]{1,12}$/)
    .filter((key) => !["root", "changedSince", "resolver"].includes(key));
  const shape = fc.oneof(
    fc.record({ root: fc.constant(ROOT), changedSince: fc.constantFrom<unknown>(undefined, false, "", 0, null) }),
    fc
      .tuple(field, fc.oneof(fc.string({ minLength: 1 }), fc.constant(true)))
      .map(([key, value]) => ({ root: ROOT, [key]: value })),
    fc
      .tuple(field, fc.string({ minLength: 1 }))
      .map(([key, value]) => ({ root: ROOT, changedSince: "HEAD", [key]: value })),
    fc.record({ root: fc.constantFrom<unknown>(undefined, 1, null), changedSince: fc.constant("HEAD") }),
  );
  await fc.assert(
    fc.asyncProperty(shape, async (call) => {
      await expect(changedFiles.findChangedFiles(call as never)).rejects.toThrow(/a shape this provider does not know/);
    }),
    options,
  );
});

/** A git repository with `files`, committed; its commit. */
const commit = (dir: string, files: Record<string, string>, message: string): string => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, dirname(path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }

  const git = (...args: string[]) => {
    const done = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@invalid", ...args], {
      cwd: dir,
      encoding: "utf8",
    });
    expect(done.status, done.stderr).toBe(0);
    return done.stdout.trim();
  };

  git("add", "-A");
  git("commit", "-q", "--no-verify", "-m", message);
  return git("rev-parse", "HEAD");
};

it("scenario: L10 real Vitest's --changed, given this provider, selects the lockfile's package and a changed source's test, never none", async () => {
  // A temp repository with three packages and a lockfile, through `createVitest` with `changed`, as
  // CI's legs and next steps run it. The second commit moves package a's dependency in the
  // lockfile and edits package c's source; b is untouched. The tree is clean, so the files come
  // from the commit given alone: a provider that lost `changedSince` would list none. Plants, each
  // run once: the provider reads `since` for `changedSince` (red: it throws); the same with the
  // shape check dropped (red: no test selected).
  // The real path: on macOS the temp folder is a link, and Vitest names files by their real path.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "vitest-changed-")));

  try {
    spawnSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
    const lock = (version: string) =>
      `---\n${stringify({
        lockfileVersion: "9.0",
        importers: {
          ".": {},
          "packages/a": { dependencies: { e: { specifier: version, version } } },
          "packages/b": { dependencies: { f: { specifier: "1.0.0", version: "1.0.0" } } },
          "packages/c": {},
        },
        packages: {
          [`e@${version}`]: { resolution: { integrity: `sha512-e${version}` } },
          "f@1.0.0": { resolution: { integrity: "sha512-f" } },
        },
        snapshots: { [`e@${version}`]: {}, "f@1.0.0": {} },
      })}`;
    const sources = Object.fromEntries(
      ["a", "b", "c"].flatMap((name) => [
        [`packages/${name}/package.json`, JSON.stringify({ name })],
        [`packages/${name}/src/${name}.ts`, `export const ${name} = 1;\n`],
        [`packages/${name}/src/${name}.test.ts`, `import { ${name} } from "./${name}.ts";\nvoid ${name};\n`],
      ]),
    );
    const base = commit(
      dir,
      { "package.json": JSON.stringify({ name: "t", private: true }), "pnpm-lock.yaml": lock("1.0.0"), ...sources },
      "base",
    );
    commit(dir, { "pnpm-lock.yaml": lock("1.0.1"), "packages/c/src/c.ts": "export const c = 2;\n" }, "change");
    const vitest = await createVitest("test", {
      root: dir,
      config: false,
      watch: false,
      changed: base,
      include: ["packages/*/src/*.test.ts"],
      forceRerunTriggers: ["**/pnpm-lock.yaml", "**/package.json"],
      experimental: { vcsProvider: changedFiles },
    });

    try {
      const picked = (await vitest.specifications.getRelevantTestSpecifications()).map((spec) =>
        relative(dir, spec.moduleId),
      );
      expect(picked.toSorted()).toEqual(["packages/a/src/a.test.ts", "packages/c/src/c.test.ts"]);
    } finally {
      await vitest.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("scenario: L15 real Vitest's --changed, given this provider and the config's own triggers, picks the test that imports a module naming .oxlintrc.json after a change to it alone, and not the test beside it", async () => {
  // Plan law L5. A temp repository of three tests, a lint config, a module the config loads, and a Vitest config
  // with a module it imports, through `createVitest` with `changed` and `vitest.config.ts`'s real
  // `forceRerunTriggers`, as CI's legs run it. `a.test.ts` imports `reader.ts`, whose text names `.oxlintrc.json`;
  // `b.test.ts` names no lint file; `c.test.ts` imports the loaded module. The Vitest config and the module it
  // imports name `.oxlintrc.json` too, as this repo's own `vitest.config.ts` and `vitest.changed.ts` do, and Vitest
  // selects every test when either changes, so neither may come back as a reader (measured on this repo: a
  // reader match that took them back picked all 776 CI tests for a change to `.oxlintrc.json`). First
  // `.oxlintrc.json` changes alone, then the loaded module alone: the second change is the one a rerun trigger on
  // the plugin folder would turn into every test, since a lint config path leaves the list the provider hands over,
  // trigger or not. Plants, each run once: `narrow` hands back the changed list for a lint file (red: no test is
  // picked after the first change); keep `**/oxlint-plugins/**` in vitest.config.ts's triggers (red: every test is
  // picked after the second); let a Vitest config or its module come back as a reader (red: every test is picked
  // after the first).
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "vitest-changed-lint-")));

  try {
    spawnSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
    const lock = `---\n${stringify({ lockfileVersion: "9.0", importers: { ".": {} }, packages: {}, snapshots: {} })}`;
    const base = commit(
      dir,
      {
        "package.json": JSON.stringify({ name: "t", private: true, type: "module" }),
        "pnpm-lock.yaml": lock,
        ".oxlintrc.json": "{}\n",
        "oxlint-plugins/loaded.ts": "export const loaded = 1;\n",
        "vitest.config.ts":
          '// The lint config, **/.oxlintrc.json, is no rerun trigger.\nimport { value } from "./vitest.helper.ts";\nexport default { test: { env: { VALUE: value } } };\n',
        "vitest.helper.ts": '// Names .oxlintrc.json in a comment.\nexport const value = "1";\n',
        "tools/reader.ts": 'export const name = ".oxlintrc.json";\n',
        "tools/a.test.ts": 'import { name } from "./reader.ts";\nvoid name;\n',
        "tools/other.ts": "export const other = 1;\n",
        "tools/b.test.ts": 'import { other } from "./other.ts";\nvoid other;\n',
        "tools/c.test.ts": 'import { loaded } from "../oxlint-plugins/loaded.ts";\nvoid loaded;\n',
      },
      "base",
    );
    const lint = commit(dir, { ".oxlintrc.json": '{ "rules": {} }\n' }, "lint config");

    const picked = async (changed: string) => {
      const vitest = await createVitest("test", {
        root: dir,
        config: join(dir, "vitest.config.ts"),
        watch: false,
        changed,
        include: ["tools/*.test.ts"],
        forceRerunTriggers: testConfig.test.forceRerunTriggers,
        experimental: { vcsProvider: changedFiles },
      });

      try {
        return (await vitest.specifications.getRelevantTestSpecifications())
          .map((spec) => relative(dir, spec.moduleId))
          .toSorted();
      } finally {
        await vitest.close();
      }
    };

    // The lint config alone: the reader's test, and not the test beside it.
    expect(await picked(base)).toEqual(["tools/a.test.ts"]);
    // The loaded module alone: its importer's test and the reader's, and not the test beside them.
    commit(dir, { "oxlint-plugins/loaded.ts": "export const loaded = 2;\n" }, "loaded module");
    expect(await picked(lint)).toEqual(["tools/a.test.ts", "tools/c.test.ts"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Plant, run once: remove "resolver" from `known` in vitest.changed.ts (red: this call throws).
it("L9 the --changed provider takes Vitest's `resolver` key and lists and narrows as it does without it", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "vitest-changed-resolver-")));

  try {
    spawnSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
    const base = commit(dir, { "a.ts": "export const a = 1;\n", "b.ts": "export const b = 1;\n" }, "base");
    commit(dir, { "a.ts": "export const a = 2;\n" }, "change");
    const without = await changedFiles.findChangedFiles({ root: dir, changedSince: base } as never);
    const given = await changedFiles.findChangedFiles({ root: dir, changedSince: base, resolver: {} } as never);

    expect(without.map((file) => relative(dir, file))).toEqual(["a.ts"]);
    expect(given).toEqual(without);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A lint change reaches the code files that name it (vitest.changed.ts, the lint config, the plugin folder and
// `layer-rules.json` are no rerun trigger: vitest.config.ts). Each law below is a property over generated
// tracked files, whose texts name a lint file, name one only in a comment, or name none; the model of what
// comes back is drawn with each file (its kind and what its text says), never worked out from the text.

/** A lint config file that changed (class a): the root's, the root blocks file, or a package's. */
const LINT_PATHS = [
  ".oxlintrc.json",
  "oxlint-blocks.json",
  "kalfa/git/oxlint-blocks.json",
  "next/packages/tuval/oxlint-blocks.json",
] as const;

/** Where a generated file lives: tooling, kalfa, next/ and the lead's scripts. */
const PLACES = [
  "oxlint-plugins",
  "scripts",
  "kalfa/git/src",
  "next/packages/tuval/src",
  "next/apps/fabrika/src/exam",
  ".agents/skills/lead/scripts",
  ".github/ci",
  "packages/fabrika/src",
];

const MODULE_SUFFIXES = [".ts", ".mts", ".tsx", ".mjs", ".js", ".cjs", ".test-support.ts"];
const TEST_SUFFIXES = [".test.ts", ".test.tsx", ".test.mts", ".test.mjs", ".test.js"];
const DOC_SUFFIXES = [".md", ".yaml", ".sh", ".txt"];
// Folders vitest.config.ts leaves out: a toy repo's files, a dependency, a build.
const IGNORED_FOLDERS = ["fixtures/repo", "node_modules/pkg", "dist"];

/** Text that names a lint config file, as code names one. */
const NAMING = [
  `const config = readFileSync(join(root, ".oxlintrc.json"), "utf8");`,
  `const blocks = join(dir, "oxlint-blocks.json");`,
  `const all = [".oxlintrc.json", "oxlint-blocks.json"];`,
  `const one = "./.oxlintrc.json";`,
  `const package = 'next/packages/tuval/oxlint-blocks.json';`,
];

/** Text that names one only in a comment. */
const COMMENTED = [
  `// the rules live in .oxlintrc.json`,
  `/* oxlint-blocks.json holds the blocks */`,
  `/**\n * Reads .oxlintrc.json.\n */`,
];

/** Text that names no lint config file, though it is about the lint tooling. */
const UNNAMING = [
  `import { rule } from "../oxlint-plugins/plant.ts";`,
  `// the oxlint run`,
  `const lint = "pnpm lint";`,
  `export const layers = 1;`,
];

const WORDS = ["import", "export", "const", "vitest", "effect", "return", ";", "{", "}", "=>", "plugin", "oxlint"];
const filler = fc.array(fc.constantFrom(...WORDS), { maxLength: 6 }).map((words) => words.join(" "));
const stem = fc.stringMatching(/^[a-z]{1,8}$/);

type Kind = "test" | "module" | "doc" | "ignored";
type Says = "none" | "names" | "comment";

/** A tracked file: its path and text, and whether a lint change must bring it back (the draw's own model). */
type Tracked = { readonly path: string; readonly text: string; readonly kind: Kind; readonly says: Says };

const picked = (file: Tracked) => (file.kind === "test" || file.kind === "module") && file.says !== "none";

const trackedFile = fc
  .record({
    stem,
    place: fc.constantFrom(...PLACES),
    kind: fc.constantFrom<Kind>("test", "module", "doc", "ignored"),
    says: fc.constantFrom<Says>("none", "names", "comment"),
    suffix: fc.nat(),
    form: fc.nat(),
    pad: filler,
  })
  .map(({ stem, place, kind, says, suffix, form, pad }): Tracked => {
    const path =
      kind === "test"
        ? `${place}/${stem}${TEST_SUFFIXES[suffix % TEST_SUFFIXES.length]}`
        : kind === "module"
          ? `${place}/${stem}${MODULE_SUFFIXES[suffix % MODULE_SUFFIXES.length]}`
          : kind === "doc"
            ? `${place}/${stem}${DOC_SUFFIXES[suffix % DOC_SUFFIXES.length]}`
            : `${place}/${IGNORED_FOLDERS[suffix % IGNORED_FOLDERS.length]}/${stem}${suffix % 2 === 0 ? ".ts" : ".test.ts"}`;
    const line =
      says === "names"
        ? NAMING[form % NAMING.length]
        : says === "comment"
          ? COMMENTED[form % COMMENTED.length]
          : UNNAMING[form % UNNAMING.length];
    return { path, text: `${pad}\n${line}\n`, kind, says };
  });

const trackedFiles = fc.uniqueArray(trackedFile, { selector: (file) => file.path, maxLength: 24 });

// Changed files that are no lint file and are no test, so they stay as they are.
const LINT_OTHERS = ["docs/guide/README.md", "apps/fabrika/src/x.ts", ".github/workflows/check.yaml"];

/** A real lockfile, since a repository has one; no lint change reads it. */
const LOCK = textOf(lockOf({ links: [[]], direct: [[]], nested: [], root: [] }));

const lintRepo = (texts: Readonly<Record<string, string>>, files: readonly string[]) =>
  repoOf({ "pnpm-lock.yaml": LOCK }, texts, [...files, "pnpm-lock.yaml"]);

/** The cases a property drew: the mutation box caps a property's count to `MUTATE_RUNS`, so a tally is read only after all of them. */
const RUNS = options.numRuns;

const complete = (tally: ReadonlyMap<string, number>, classes: readonly string[], law: string) => {
  const drawn = tally.get("case") ?? 0;
  const cap = Number(process.env["MUTATE_RUNS"]) || RUNS;

  expect(drawn, `${law} drew its cases`).toBe(Math.min(RUNS, cap));

  if (cap >= RUNS) {
    expect(
      classes.filter((name) => (tally.get(name) ?? 0) === 0),
      `${law} reached each class of the draw`,
    ).toEqual([]);
  }
};

const count = (tally: Map<string, number>, name: string) => tally.set(name, (tally.get(name) ?? 0) + 1);

it("L19 a change to a lint config file alone brings back the code files that name a lint config, and never selects every test", () => {
  // Plan law L1 of the lint-per-package plan. Plants, each run once on vitest.changed.ts and restored: `narrow`
  // hands back the changed list for a lint file (red: the lint path is in the list and no reader is); the match
  // drops the fixtures, node_modules and dist exclusion (red on an ignored file); the match takes a doc too (red).
  const tally = new Map<string, number>();
  fc.assert(
    fc.property(
      fc.record({ lint: fc.constantFrom(...LINT_PATHS), files: trackedFiles, others: fc.subarray(LINT_OTHERS) }),
      ({ lint, files, others }) => {
        const texts = Object.fromEntries(files.map((file) => [file.path, file.text]));
        const repo = lintRepo(texts, [lint, ...others, ...files.map((file) => file.path)]);
        const out = narrow([lint, ...others], repo);

        count(tally, "case");
        count(tally, lint);

        for (const file of files) {
          count(tally, `${file.kind} ${file.says}`);
        }

        expect(out.toSorted()).toEqual(
          [...new Set([...others, ...files.filter(picked).map((file) => file.path)])].toSorted(),
        );
      },
    ),
    { ...options, numRuns: RUNS },
  );
  complete(
    tally,
    [
      ...LINT_PATHS,
      "test names",
      "test comment",
      "test none",
      "module names",
      "module comment",
      "module none",
      "doc names",
      "ignored names",
    ],
    "L19",
  );
});

it("L20 a module that names a lint config comes back, a test that names none does not, and a name in a comment counts", () => {
  // Plan law L2. Plants, each run once on vitest.changed.ts and restored: take only test files from the match
  // (red: a module is missing); match every test (red: a test that names none comes back); strip comments before
  // matching (red: a commented name is missing).
  const named = (tag: string, texts: readonly string[], suffixes: readonly string[]) =>
    fc.uniqueArray(
      fc
        .record({ stem, place: fc.constantFrom(...PLACES), suffix: fc.nat(), form: fc.nat(), pad: filler })
        .map(({ stem, place, suffix, form, pad }) => ({
          path: `${place}/${stem}-${tag}${suffixes[suffix % suffixes.length]}`,
          text: `${pad}\n${texts[form % texts.length]}\n`,
        })),
      { selector: (file) => file.path, minLength: 1, maxLength: 4 },
    );
  fc.assert(
    fc.property(
      fc.record({
        lint: fc.constantFrom(...LINT_PATHS),
        // (d) a module, no test, whose code names the file; it must come back so Vitest walks its importers.
        modules: named("d", NAMING, MODULE_SUFFIXES),
        // (e) a test that names no lint file.
        plain: named("e", UNNAMING, TEST_SUFFIXES),
        // (f) a test that names a lint file only in a comment.
        commented: named("f", COMMENTED, TEST_SUFFIXES),
      }),
      ({ lint, modules, plain, commented }) => {
        const every = [...modules, ...plain, ...commented];
        const out = narrow(
          [lint],
          lintRepo(Object.fromEntries(every.map((file) => [file.path, file.text])), [
            lint,
            ...every.map((file) => file.path),
          ]),
        );

        for (const file of modules) {
          expect(out, `module ${file.path}`).toContain(file.path);
        }

        for (const file of commented) {
          expect(out, `commented ${file.path}`).toContain(file.path);
        }

        for (const file of plain) {
          expect(out, `plain ${file.path}`).not.toContain(file.path);
        }
      },
    ),
    options,
  );
});

/** A module the lint config loads (class b): under the plugin folder or `vendor/`, at any depth, and no test. */
const loadedModule = fc
  .record({
    place: fc.constantFrom("oxlint-plugins", "oxlint-plugins/rules", "vendor", "vendor/pkg/lib"),
    stem,
    suffix: fc.constantFrom(".ts", ".mjs", ".js", ".cjs", ".mts"),
    test: fc.boolean(),
  })
  .map(({ place, stem, suffix, test }) => ({
    path: `${place}/${stem}${test ? ".test.ts" : suffix}`,
    test,
  }));

it("L21 a changed module the lint config loads stays in the list and adds the code files that name a lint config, and a changed test beside it adds none", () => {
  // Plan law L3. Plants, each run once on vitest.changed.ts and restored: return only the readers, the path
  // dropped (red: the module is missing); return only the path (red: the readers are missing); take a test in
  // the folder as a loaded module too (red: a changed test brings the readers).
  const tally = new Map<string, number>();
  fc.assert(
    fc.property(
      fc.record({ loaded: loadedModule, files: trackedFiles, names: fc.boolean() }),
      ({ loaded, files, names }) => {
        // The changed module itself may name a lint file: it is in the list once.
        const own =
          names && !files.some((file) => file.path === loaded.path) ? [{ path: loaded.path, text: NAMING[0]! }] : [];
        const texts = Object.fromEntries([...files, ...own].map((file) => [file.path, file.text]));
        const repo = lintRepo(texts, [loaded.path, ...files.map((file) => file.path)]);
        const out = narrow([loaded.path], repo);

        count(tally, "case");
        count(tally, loaded.test ? "a test" : "a module");

        expect(out.toSorted()).toEqual(
          [...new Set([loaded.path, ...(loaded.test ? [] : files.filter(picked).map((file) => file.path))])].toSorted(),
        );
      },
    ),
    { ...options, numRuns: RUNS },
  );
  complete(tally, ["a test", "a module"], "L21");
});

/** Text that names `layer-rules.json`, as code names it. */
const LAYER_NAMING = [
  `const rules = JSON.parse(readFileSync(join(root, "layer-rules.json"), "utf8"));`,
  `import rules from "../layer-rules.json" with { type: "json" };`,
];

it("L22 a changed layer-rules.json brings back the code files that name it, and no lint config reader that does not", () => {
  // Plan law L4. Plant, run once on vitest.changed.ts and restored: match `layer-rules.json` with the lint
  // config's pattern (red: a file that names only layer-rules.json is missing, and a lint reader comes back).
  const tally = new Map<string, number>();
  const who = fc.constantFrom("none", "lint", "layer", "both", "layer in a comment");
  fc.assert(
    fc.property(
      fc.uniqueArray(
        fc.record({ stem, place: fc.constantFrom(...PLACES), test: fc.boolean(), who, form: fc.nat(), pad: filler }),
        { selector: (file) => `${file.place}/${file.stem}`, maxLength: 20 },
      ),
      (drawn) => {
        const files = drawn.map(({ stem, place, test, who, form, pad }) => ({
          path: `${place}/${stem}${test ? ".test.ts" : ".ts"}`,
          who,
          text: `${pad}\n${
            {
              none: UNNAMING[form % UNNAMING.length],
              lint: NAMING[form % NAMING.length],
              layer: LAYER_NAMING[form % LAYER_NAMING.length],
              both: `${NAMING[form % NAMING.length]}\n${LAYER_NAMING[form % LAYER_NAMING.length]}`,
              "layer in a comment": `// the table in layer-rules.json`,
            }[who]
          }\n`,
        }));
        const repo = lintRepo(Object.fromEntries(files.map((file) => [file.path, file.text])), [
          "layer-rules.json",
          ...files.map((file) => file.path),
        ]);
        const out = narrow(["layer-rules.json"], repo);

        count(tally, "case");

        for (const file of files) {
          count(tally, file.who);
        }

        expect(out.toSorted()).toEqual(
          files
            .filter((file) => file.who === "layer" || file.who === "both" || file.who === "layer in a comment")
            .map((file) => file.path)
            .toSorted(),
        );
      },
    ),
    { ...options, numRuns: RUNS },
  );
  complete(tally, ["none", "lint", "layer", "both", "layer in a comment"], "L22");
});

/** The chain's helper: a module that names the lint config, which no test imports. */
const HELPER = 'export const name = ".oxlintrc.json";\n';

/** One scratch repo: the files of a case, a real reader and a plain module beside them. */
const chainRepo = (files: Readonly<Record<string, string>>) => {
  const texts = {
    "tools/reader.ts": 'export const name = ".oxlintrc.json";\n',
    "tools/other.ts": "export const other = 1;\n",
    ...files,
  };
  return lintRepo(texts, Object.keys(texts));
};

/**
 * What `narrow` hands back for a change to `.oxlintrc.json` alone: the config's own import chain is left out of
 * the readers (Vitest selects every test when one of its files changes), so `helper` never comes back, and
 * the real reader does. Each row is one way the chain is written or found.
 */
const CHAINS: readonly { readonly form: string; readonly files: Record<string, string> }[] = [
  {
    form: "a plain import",
    files: { "vitest.config.ts": 'import { name } from "./helper.ts";\nvoid name;\n', "helper.ts": HELPER },
  },
  {
    form: "an export from",
    files: { "vitest.config.ts": 'export * from "./helper.ts";\n', "helper.ts": HELPER },
  },
  {
    form: "a multi-line import, whose from is on a line of its own",
    files: { "vitest.config.ts": 'import {\n  name,\n} from "./helper.ts";\nvoid name;\n', "helper.ts": HELPER },
  },
  {
    form: "a side-effect import",
    files: { "vitest.config.ts": 'import "./helper.ts";\n', "helper.ts": HELPER },
  },
  {
    form: "a dynamic import",
    files: { "vitest.config.ts": 'const loaded = await import("./helper.ts");\nvoid loaded;\n', "helper.ts": HELPER },
  },
  {
    form: "a name with no extension that is a .mts file",
    files: { "vitest.config.ts": 'import { name } from "./helper";\nvoid name;\n', "helper.mts": HELPER },
  },
  {
    form: "a folder with an index.ts",
    files: { "vitest.config.ts": 'import { name } from "./lib";\nvoid name;\n', "lib/index.ts": HELPER },
  },
  {
    form: "a folder with an index.js",
    files: { "vitest.config.ts": 'import { name } from "./lib";\nvoid name;\n', "lib/index.js": HELPER },
  },
  {
    form: "a file the config's own helper imports",
    files: {
      "vitest.config.ts": 'import { first } from "./first.ts";\nvoid first;\n',
      "first.ts": 'import { name } from "./helper.ts";\nexport const first = name;\n',
      "helper.ts": HELPER,
    },
  },
  {
    form: "a setup file's import, beside a config that imports nothing",
    files: {
      "vitest.config.ts": "export default {};\n",
      "vitest.setup.ts": 'import { name } from "./helper.ts";\nvoid name;\n',
      "helper.ts": HELPER,
    },
  },
];

it.each(CHAINS)(
  "vector: L16 a module the config reaches through $form comes back as no reader of a lint change",
  ({ files }) => {
    // Plan law L5's import chain, one row per form. Plants, each run once on vitest.changed.ts in a scratch copy and
    // restored: drop the multi-line `} from` alternative of `IMPORT` (red on the multi-line row), the side-effect
    // `import "./x"` alternative (red on the side-effect row), the dynamic `import("./x")` alternative (red on the
    // dynamic row), `.mts` from the extension list (red on the .mts row), `/index.ts` and `/index.js` (red on each
    // index row), and `|setup` from `RUNNER` (red on the setup row). Each red is the helper in the list.
    const out = narrow([".oxlintrc.json"], chainRepo(files));
    expect(out).toEqual(["tools/reader.ts"]);
  },
);

it("vector: L17 a vitest config inside fixtures/, node_modules/ or dist/ roots no chain, so a module it imports still comes back as a reader", () => {
  // Plan law L5. Plant, run once on vitest.changed.ts in a scratch copy and restored: `code(file)` dropped from the
  // choice of chain roots (red: the helper a toy repo's config imports is missing from the list).
  for (const folder of IGNORED_FOLDERS) {
    const out = narrow(
      [".oxlintrc.json"],
      chainRepo({
        "vitest.config.ts": "export default {};\n",
        [`${folder}/vitest.config.ts`]: 'import { name } from "../../tools/helper.ts";\nvoid name;\n',
        "tools/helper.ts": HELPER,
      }),
    );
    expect(out.toSorted(), folder).toEqual(["tools/helper.ts", "tools/reader.ts"]);
  }
});

it("vector: L18 a lint file inside fixtures/, node_modules/ or dist/ is no lint change: it stays in the list and brings back no reader", () => {
  // Plan law L1. Plant, run once on vitest.changed.ts in a scratch copy and restored: `lint()` without the
  // `!OUTSIDE` exclusion (red: the lint file leaves the list and the reader takes its place).
  for (const folder of IGNORED_FOLDERS) {
    for (const name of [".oxlintrc.json", "oxlint-blocks.json"]) {
      const path = `${folder}/${name}`;
      const out = narrow([path], chainRepo({ "vitest.config.ts": "export default {};\n", [path]: "{}\n" }));
      expect(out, path).toEqual([path]);
    }
  }
});

/**
 * What `narrow` hands back for a change to one module under `oxlint-plugins/` or `vendor/`: the module itself, and
 * the tests that run it without importing it (a child process, a path built from a folder), which Vitest's import
 * graph never reaches. Each row is one way a test names the module, or a way it does not.
 */
const BESIDE: readonly {
  readonly form: string;
  readonly changed: string;
  readonly files: Readonly<Record<string, string>>;
  readonly brings: readonly string[];
}[] = [
  {
    form: "a child process run on the module's path from the top",
    changed: "oxlint-plugins/stylelint.ts",
    files: {
      "oxlint-plugins/stylelint.test.ts":
        'const run = (repo: string) => spawnSync(process.execPath, ["oxlint-plugins/stylelint.ts"], { cwd: repo });\n',
    },
    brings: ["oxlint-plugins/stylelint.test.ts"],
  },
  {
    form: "a path built from the test's own folder and the module's file name",
    changed: "oxlint-plugins/exact-versions.ts",
    files: {
      "oxlint-plugins/exact-versions.test.ts": 'const SCRIPT = join(import.meta.dirname, "exact-versions.ts");\n',
    },
    brings: ["oxlint-plugins/exact-versions.test.ts"],
  },
  {
    form: "a module in a folder the test builds its paths from",
    changed: "oxlint-plugins/css/no-raw-color.ts",
    files: {
      "oxlint-plugins/stylelint.test.ts": 'const FIXTURES = join(import.meta.dirname, "css/fixtures");\n',
    },
    brings: ["oxlint-plugins/stylelint.test.ts"],
  },
  {
    form: "a data file below a folder the test builds its paths from",
    changed: "oxlint-plugins/css/fixtures/bad.css",
    files: {
      "oxlint-plugins/stylelint.test.ts": 'const FIXTURES = join(import.meta.dirname, "css/fixtures");\n',
    },
    brings: ["oxlint-plugins/stylelint.test.ts"],
  },
  {
    form: "a vendored package's module named by a relative URL from a test in its own package",
    changed: "vendor/anti-slop/src/index.ts",
    files: {
      "vendor/anti-slop/src/rules/spacing-cli.test.ts":
        'const plugin = fileURLToPath(new URL("../index.ts", import.meta.url));\n',
    },
    brings: ["vendor/anti-slop/src/rules/spacing-cli.test.ts"],
  },
  {
    form: "a test outside both folders that names the module's path from the top",
    changed: "oxlint-plugins/lint.ts",
    files: { "scripts/runner.test.ts": 'const lint = join(root, "oxlint-plugins/lint.ts");\n' },
    brings: ["scripts/runner.test.ts"],
  },
  {
    form: "a test in the plugin folder that names a vendored module's path from the top",
    changed: "vendor/anti-slop/src/index.ts",
    files: { "oxlint-plugins/anti-slop.test.ts": '"anti-slop": "vendor/anti-slop/src/index.ts",\n' },
    brings: ["oxlint-plugins/anti-slop.test.ts"],
  },
  {
    form: "a module beside it that runs it by its file name",
    changed: "oxlint-plugins/lint.ts",
    files: { "oxlint-plugins/plant.ts": 'const LINT = join(import.meta.dirname, "lint.ts");\n' },
    brings: ["oxlint-plugins/plant.ts"],
  },
  {
    form: "only other modules' names, which hold this one's name inside theirs",
    changed: "oxlint-plugins/stylelint.ts",
    files: {
      "oxlint-plugins/other.test.ts":
        'const a = join(import.meta.dirname, "no-stylelint.ts");\nconst b = "stylelint.tsx";\nconst c = "stylelint.ts.map";\n',
    },
    brings: [],
  },
  {
    form: "only the bare file name, in a test outside both folders",
    changed: "oxlint-plugins/stylelint.ts",
    files: { "scripts/runner.test.ts": 'const name = "stylelint.ts";\n' },
    brings: [],
  },
  {
    form: "only words that share the folder's name with a file extension or a longer name",
    changed: "oxlint-plugins/css/no-raw-color.ts",
    files: {
      "oxlint-plugins/other.test.ts": 'const a = "css-support.ts";\nconst b = "tokens.css";\nconst c = "mycss";\n',
    },
    brings: [],
  },
  {
    form: "a relative URL to a file of the same name, in another vendored package",
    changed: "vendor/anti-slop/src/index.ts",
    files: {
      "vendor/other/src/rules/spacing-cli.test.ts":
        'const plugin = fileURLToPath(new URL("../index.ts", import.meta.url));\n',
    },
    brings: [],
  },
];

it.each(BESIDE)(
  "vector: L23 a changed module under oxlint-plugins/ or vendor/ brings back the tests that run it without importing it: $form",
  ({ changed, files, brings }) => {
    // Fix round of the review of T2425. Before this slice `**/oxlint-plugins/**` was a rerun trigger, so a change
    // there ran oxlint-plugins/stylelint.test.ts, which runs oxlint-plugins/stylelint.ts as a child process and
    // never imports it. Plants, each run once on vitest.changed.ts in a scratch copy and restored: return no
    // test for a loaded module (red on every row that brings one); match a name without its boundary (red on
    // the row of other modules' names); drop the `AREA` check from a bare name (red on the two rows of a test
    // outside the folder).
    const texts: Record<string, string> = { [changed]: "export const x = 1;\n", ...files };
    const out = narrow([changed], lintRepo(texts, Object.keys(texts)));

    expect(out.toSorted()).toEqual([changed, ...brings].toSorted());
  },
);

/** Import cycles, each a config chain that comes back to a file it has seen. */
const CYCLES: readonly { readonly form: string; readonly files: Record<string, string> }[] = [
  {
    form: "two modules that import each other",
    files: {
      "vitest.config.ts": 'import "./a.ts";\n',
      "a.ts": 'import "./b.ts";\n',
      "b.ts": 'import "./a.ts";\nexport const name = ".oxlintrc.json";\n',
    },
  },
  {
    form: "a module that imports itself",
    files: {
      "vitest.config.ts": 'import "./a.ts";\n',
      "a.ts": 'import "./a.ts";\nexport const name = ".oxlintrc.json";\n',
    },
  },
  {
    form: "a cycle back to the config itself",
    files: {
      "vitest.config.ts": 'import "./a.ts";\n',
      "a.ts": 'import "./vitest.config.ts";\nexport const name = ".oxlintrc.json";\n',
    },
  },
];

it.each(CYCLES)(
  "vector: L24 a config chain with an import cycle ends, and leaves out its modules as any other chain does: $form",
  ({ files }) => {
    // Fix round of the review of T2425. Plant, run once on vitest.changed.ts in a scratch copy and restored:
    // `if (!chain.has(next))` in `configChain` replaced by `if (true)` (red: the walk never ends. Here the
    // repository reads count, and the case fails once a file is read 200 times, since a loop that never ends
    // would stick the run and no timeout stops a loop that is not waiting).
    const texts: Record<string, string> = {
      "tools/reader.ts": 'export const name = ".oxlintrc.json";\n',
      ...files,
    };
    let reads = 0;
    const repo: Repository = {
      before: (path) => texts[path],
      now: (path) => {
        reads += 1;

        if (reads > 200) {
          throw new Error("the config chain reads the same files again and again");
        }

        return texts[path];
      },
      files: Object.keys(texts),
    };

    expect(narrow([".oxlintrc.json"], repo)).toEqual(["tools/reader.ts"]);
  },
);

/**
 * The tests of this repo that run a module of the plugin folder or `vendor/` without importing it, found by
 * reading every test under both folders for a file name or path that no import reaches (the review's search).
 */
const RUN_BY_NAME = [
  ["oxlint-plugins/stylelint.ts", "oxlint-plugins/stylelint.test.ts"],
  ["oxlint-plugins/css/no-raw-color.ts", "oxlint-plugins/stylelint.test.ts"],
  ["oxlint-plugins/exact-versions.ts", "oxlint-plugins/exact-versions.test.ts"],
  ["oxlint-plugins/parallel.ts", "oxlint-plugins/parallel.test.ts"],
  ["oxlint-plugins/workspace-reach.ts", "oxlint-plugins/workspace-reach.test.ts"],
  ["oxlint-plugins/law-ids.ts", "oxlint-plugins/law-ids.test.ts"],
  ["vendor/anti-slop/src/index.ts", "vendor/anti-slop/src/rules/require-readable-spacing-cli.test.ts"],
] as const;

it.each(RUN_BY_NAME)(
  "vector: L25 on this repo's own files, a change to %s brings back %s, which runs it without importing it",
  (changed, test) => {
    // L23 on this repo's own files, as L12 is L11's. Plant, run once on vitest.changed.ts in a scratch copy and
    // restored: the same as L23's first plant (red on every row: the test is not in the answer).
    const listed = spawnSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8", maxBuffer: 2 ** 28 });
    expect(listed.status, listed.stderr).toBe(0);

    const now = (path: string) => {
      try {
        return readFileSync(join(ROOT, path), "utf8");
      } catch {
        return undefined;
      }
    };
    const files = listed.stdout.split("\0").filter((file) => file !== "");

    expect(files).toContain(test);
    expect(narrow([changed], { before: now, now, files })).toContain(test);
  },
);

// L11. Which tests a narrowed change selects beyond its packages: the readers, tests whose text names the
// changed file by its path from the top, or holds a quoted glob that lists it. Many tests scan every
// manifest or tsconfig (`git ls-files "kalfa/*/package.json"`), so the glob is the declaration, as an
// `inputs` glob is in Nx and Turborepo. A glob is a quoted string with a `*` whose last part holds a
// letter, so `"*"`, `"**"` and `"**/*"` list nothing; a bare file name (`writeFileSync("package.json")`)
// is no reader, as L4 and L5 hold. A glob with no `/` lists a file at any depth, as a git pathspec does.
//
// The reader classes, one per generated test file:
//   (a) names the changed path from the top         (b) a glob with a `/` that lists it
//   (c) a glob with no `/` that lists it at depth   (d) a `**/` glob that lists it
//   (e) only stars                                  (f) a glob that lists other paths only
//   (g) names only the bare file name               (h) a reader of class (a) to (d) under oxlint-plugins/,
//                                                       a rerun trigger's folder, which Vitest then sees
// A lockfile has no folder and no bare name that is not its path, so (b) and (g) are none for it.
//
// Plants, each run once on vitest.changed.ts and restored (the build's `reads`, `globs` and `lists` are
// planted in a copy of the tree): `reads` checks only the glob branch (red on (a): a test naming the full
// path is dropped); drop the glob branch from `reads` (red on (b), (c) and (d): the scanners are dropped);
// `lists` without `basename: true` (red on (c): a pathspec glob lists nothing nested); drop the letter
// check in `globs` (red on (e): every test selected); match a glob against the file name alone, ignoring
// its folders (red on (f): a glob of other folders selects the test); count a bare file name as a reader
// (red on (g): every fixture writer is selected); filter readers under a trigger folder out of the answer
// (red on (h): the answer lacks the reader, so Vitest would not select all).
type ChangeKind = "lock" | "manifest" | "tsconfig";

const READER_CLASSES = ["a", "b", "c", "d", "e", "f", "g"] as const;

type ReaderClass = (typeof READER_CLASSES)[number];

/** The glob each of (b), (c) and (d) holds, by what changed. A lockfile has no `/` glob that lists it. */
const GLOBS: Record<"b" | "c" | "d", Partial<Record<ChangeKind, string>>> = {
  b: { manifest: "packages/*/package.json", tsconfig: "packages/*/tsconfig.json" },
  c: { lock: "*lock.yaml", manifest: "*package.json", tsconfig: "*tsconfig*.json" },
  d: { lock: "**/pnpm-lock.yaml", manifest: "**/package.json", tsconfig: "**/tsconfig*.json" },
};

const STARS = ["*", "**", "**/*"];

/**
 * Globs that list other paths only. For a manifest and a tsconfig, one holds the changed file's own name, so a
 * match on the name alone is caught. A lockfile's path is its name, which a text naming it holds whole, so its
 * globs list other files.
 */
const OTHERS: Record<ChangeKind, readonly string[]> = {
  lock: ["docs/*/*.md", "next/**/*.yml", "packages/*/README.md"],
  manifest: ["next/*/package.json", "kalfa/*/package.json", "packages/*/README.md"],
  tsconfig: ["next/*/tsconfig.json", "kalfa/*/tsconfig*.json", "packages/*/README.md"],
};

const BARE: Partial<Record<ChangeKind, string>> = {
  manifest: `writeFileSync(QUOTEpackage.jsonQUOTE, "{}")`,
  tsconfig: `readFileSync(QUOTEtsconfig.jsonQUOTE)`,
};

/** A test file's text of a class, and whether that class reads `path`; `undefined` when `kind` has no such class. */
const readerText = (
  kind: ChangeKind,
  path: string,
  cls: ReaderClass,
  quote: string,
  pick: number,
): { readonly text: string; readonly reads: boolean } | undefined => {
  const quoted = (value: string) => `${quote}${value}${quote}`;
  const scan = (glob: string) => `execFileSync("git", ["ls-files", ${quoted(glob)}])`;

  switch (cls) {
    case "a":
      return { text: `readFileSync(join(ROOT, ${quoted(path)}))`, reads: true };
    case "b":
    case "c":
    case "d": {
      const glob = GLOBS[cls][kind];
      return glob === undefined ? undefined : { text: scan(glob), reads: true };
    }
    case "e":
      return { text: `const everything = ${quoted(STARS[pick % STARS.length]!)};`, reads: false };
    case "f":
      return { text: scan(OTHERS[kind][pick % OTHERS[kind].length]!), reads: false };
    case "g": {
      const bare = BARE[kind];
      return bare === undefined ? undefined : { text: bare.replaceAll("QUOTE", quote), reads: false };
    }
  }
};

// `under` puts a reader of class (a) to (d) in oxlint-plugins/, which makes (h); the others stay in tools/.
const ReaderDraw = fc.record({
  cls: fc.constantFrom(...READER_CLASSES),
  under: fc.boolean(),
  quote: fc.constantFrom('"', "'", "`"),
  pick: fc.nat(2),
});

it("L11 a narrowed change selects every test that names its path or holds a glob listing it, and no test whose globs list other paths or are only stars", () => {
  const runs = options.numRuns;
  const reached = new Set<string>();
  let drawn = 0;

  fc.assert(
    fc.property(
      shapes,
      fc.nat(),
      fc.constantFrom<ChangeKind>("lock", "manifest", "tsconfig"),
      fc.array(ReaderDraw, { maxLength: 6 }),
      (shape, pick, kind, draws) => {
        drawn += 1;
        const i = pick % shape.links.length;
        const start = lockOf(shape);
        const lock = textOf(start);
        const path = {
          lock: "pnpm-lock.yaml",
          manifest: `${dirOf(i)}/package.json`,
          tsconfig: `${dirOf(i)}/tsconfig.json`,
        }[kind];

        // Each draw becomes one test file, outside every package the change reaches. A class a kind has
        // none of is a test that names the path (a).
        const made = draws.map((draw, n) => {
          const asked = readerText(kind, path, draw.cls, draw.quote, draw.pick);
          const text = asked ?? readerText(kind, path, "a", draw.quote, draw.pick)!;
          const cls = asked === undefined ? "a" : draw.cls;
          const under = draw.under && text.reads;

          reached.add(`${kind}:${cls}`);

          if (under) {
            reached.add(`${kind}:h`);
            reached.add(`h:${cls}`);
          }

          return { file: `${under ? "oxlint-plugins" : "tools"}/reader-${n}.test.ts`, ...text };
        });
        const texts = Object.fromEntries(made.map(({ file, text }) => [file, text]));
        const files = (more: readonly string[]) => [...filesOf(shape), ...more, ...made.map(({ file }) => file)];
        const extended = (target: string) => `{\n  "extends": "${target}",\n  "include": ["src"]\n}\n`;
        const other = shape.links.length > 1 ? dirOf((i + 1) % shape.links.length) : undefined;

        const changed = [path, "docs/x.md"];
        const repo =
          kind === "lock"
            ? (() => {
                // Package i gains a dependency: its lockfile entry changes, and nothing else does.
                const now = copy(start);
                const entry = now.main["importers"][dirOf(i)];
                entry.dependencies = { ...entry.dependencies, extra: { specifier: "1.0.0", version: "1.0.0" } };
                now.main["packages"]["extra@1.0.0"] = { resolution: { integrity: "sha512-extra" } };
                now.main["snapshots"]["extra@1.0.0"] = {};
                return repoOf({ "pnpm-lock.yaml": lock }, { "pnpm-lock.yaml": textOf(now), ...texts }, files([]));
              })()
            : kind === "manifest"
              ? repoOf(
                  { "pnpm-lock.yaml": lock, [path]: "{}" },
                  { [path]: '{"exports":"./src/a.ts"}', ...texts },
                  files([]),
                )
              : repoOf(
                  {
                    "pnpm-lock.yaml": lock,
                    "tsconfig.json": extended("./tsconfig.base.json"),
                    [path]: extended("../../tsconfig.base.json"),
                    ...(other === undefined
                      ? {}
                      : { [`${other}/tsconfig.json`]: extended("../../tsconfig.base.json") }),
                    ...texts,
                  },
                  {},
                  files([
                    "tsconfig.json",
                    "tsconfig.base.json",
                    path,
                    ...(other === undefined ? [] : [`${other}/tsconfig.json`]),
                  ]),
                );

        const out = narrow(changed, repo);
        const readers = made.filter(({ reads }) => reads).map(({ file }) => file);

        expect(out.toSorted()).toEqual(
          ["docs/x.md", ...selected(dependents(shape, [dirOf(i)])), ...readers].toSorted(),
        );
        // Narrowed: the change's own path is swapped for what it reaches, never kept (which selects all).
        expect(out).not.toContain(path);
      },
    ),
    options,
  );

  // Every case the law names was drawn, in the full count. Fast-check's own runner draws `runs` cases, so
  // a lost counter or a changed count fails here and never skips the check quietly. A lockfile has no (b)
  // and no (g).
  const required = [
    ...(["lock", "manifest", "tsconfig"] as const).flatMap((kind) => [
      ...READER_CLASSES.filter((cls) => kind !== "lock" || (cls !== "b" && cls !== "g")).map((cls) => `${kind}:${cls}`),
      `${kind}:h`,
    ]),
    ...["a", "b", "c", "d"].map((cls) => `h:${cls}`),
  ];

  expect(drawn).toBe(runs);
  expect(required.filter((name) => !reached.has(name))).toEqual([]);
});

// L12. L11 on this repo's own files: the three tests that scan every manifest or tsconfig by glob are in the
// answer for a change to `kalfa/git`'s own file, which the plain path read missed (the scratch run of
// 2026-11-28). The repository is `git ls-files` at the test's head and the files as they are, so the
// manifest and the lockfile read are the real ones. Plant, run once on vitest.changed.ts and restored: the
// same as L11's first plant (red: none of the three is in the answer).
it("vector: L12 on this repo's own files, a change to kalfa/git's manifest or tsconfig holds the tests that scan every one by glob", () => {
  const listed = spawnSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8", maxBuffer: 2 ** 28 });
  expect(listed.status, listed.stderr).toBe(0);

  const files = listed.stdout.split("\0").filter((file) => file !== "");
  const now = (path: string) => {
    try {
      return readFileSync(join(ROOT, path), "utf8");
    } catch {
      return undefined;
    }
  };
  // The files as they are: the change itself is the path in the list, so no script or key differs.
  const repo: Repository = { before: now, now, files };

  const manifest = narrow(["kalfa/git/package.json"], repo);

  expect(manifest).not.toContain("kalfa/git/package.json");
  expect(manifest).toContain("oxlint-plugins/kalfa-manifests.test.ts");

  const tsconfig = narrow(["kalfa/git/tsconfig.json"], repo);

  expect(tsconfig).not.toContain("kalfa/git/tsconfig.json");
  expect(tsconfig).toContain("oxlint-plugins/duplicate-packages.test.ts");
  expect(tsconfig).toContain("oxlint-plugins/vendored.test.ts");
});
