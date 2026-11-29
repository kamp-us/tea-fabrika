// `pnpm lint:manifests`: p65, `next/` stands alone (docs/plan/tier-1-detail.md, "Packages" and p65).
// Each package's `package.json` is private at 0.0.0, has no side effects and a typecheck script, and
// depends on nothing of today's: no `-old` package, and no workspace package outside `next/` but the
// design package, which only the window and the app may take. This was the manifest half of the
// exam's `deps.integration.test.ts` until the exam-to-lint rule made it a lint command; the import half is the rule
// `fabrika/package-deps`, and the bundle laws stay in that test. Its laws are in
// `next-manifests.test.ts`.
//
// It also holds today's frozen packages (ticket 2496): no CI job type-checks today's version, so no
// package under the root `packages/`, `programs/` or `apps/` has a `typecheck` script for
// `pnpm -r typecheck` to run, but the design package, which `next/` builds on and which stays checked.
//
//   node oxlint-plugins/next-manifests.ts            # this repo
//   node oxlint-plugins/next-manifests.ts <folder>   # another tree, as the test does
//
// A package is a child folder of `next/packages`, `next/programs` or `next/apps` (pnpm-workspace.yaml's
// next/ globs) that holds a `package.json`. Exit 0 when every manifest passes, 1 on a fault.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";

const GROUPS = ["packages", "programs", "apps"] as const;

const Names = Schema.optional(Schema.Record(Schema.String, Schema.String));

const Manifest = Schema.Struct({
  name: Schema.String,
  version: Schema.optional(Schema.String),
  private: Schema.optional(Schema.Boolean),
  sideEffects: Schema.optional(Schema.Unknown),
  scripts: Names,
  dependencies: Names,
  devDependencies: Names,
  peerDependencies: Names,
  optionalDependencies: Names,
});

const readManifest = Schema.decodeUnknownSync(Schema.fromJsonString(Manifest));

/** p65's one outside package: the design package, shared by
 *  both versions, which the window (`@kampus/tuval`) and the app import. No other `next/` package may. */
const DESIGN = "@kampus/fabrika-design";

const DESIGN_TAKERS: ReadonlySet<string> = new Set(["@kampus/tuval", "@kampus/fabrika"]);

/** The config engine moved out of `next/` to `kalfa/config` (our tooling is a few @kalfa packages grouped by domain). The approved plan names its two
 *  consumers: the library (kalfa-config-PLAN.md:310) and the app (kalfa-config-package-amendment-PLAN.md:224).
 *  No other `next/` package may name it. */
const CONFIG = "@kalfa/config";

const CONFIG_TAKERS: ReadonlySet<string> = new Set(["@kampus/libfabrika", "@kampus/fabrika"]);

/** The shared test settings a package's vitest.config.ts merges: any `next/` package may name it, as a dev dependency
 *  only (the owner's yes of 2026-11-28; decisions 0098 and 0047). */
const QUALITY = "@kalfa/quality";

/** What is wrong with a manifest, as the command prints it. */
const REASONS = {
  public: "not private",
  version: "version is not 0.0.0",
  sideEffects: "sideEffects is not false",
  typecheck: "no typecheck script",
  today: "depends on today's version",
  outside: "depends on a workspace package outside next/",
  frozen: "today's frozen package has a typecheck script",
  design: "the design package has no typecheck script",
} as const;

/** One manifest fault: the manifest, from the top of the tree, which fault, and the dependency it names. */
interface ManifestFault {
  readonly file: string;
  readonly reason: keyof typeof REASONS;
  readonly dependency?: string;
}

/** Each package of one of the three groups under `top` (`next/` or the root), by its manifest. */
const packagesIn = (root: string, top: string) =>
  GROUPS.flatMap((group) => {
    const folder = join(root, top, group);

    return existsSync(folder)
      ? readdirSync(folder, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && existsSync(join(folder, entry.name, "package.json")))
          .map((entry) => {
            const file = join(top, group, entry.name, "package.json");

            return { file, manifest: readManifest(readFileSync(join(root, file), "utf8")) };
          })
      : [];
  });

/** Today's frozen packages: a typecheck script on any but the design package, and none on it. */
const frozenFaults = (root: string): ReadonlyArray<ManifestFault> =>
  packagesIn(root, "").flatMap(({ file, manifest: m }): ReadonlyArray<ManifestFault> => {
    const checked = m.scripts?.["typecheck"] !== undefined;

    if (m.name === DESIGN) {
      return checked ? [] : [{ file, reason: "design" }];
    }

    return checked ? [{ file, reason: "frozen" }] : [];
  });

/** Every manifest fault of the `next/` packages under `root`, then of today's frozen ones. */
export const manifestFaults = (root: string): ReadonlyArray<ManifestFault> => {
  const packages = packagesIn(root, "next");

  const ours = new Set(packages.map((pkg) => pkg.manifest.name));

  return packages
    .flatMap(({ file, manifest: m }): ReadonlyArray<ManifestFault> => {
      const listed = [m.dependencies, m.peerDependencies, m.optionalDependencies, m.devDependencies].flatMap((names) =>
        Object.entries(names ?? {}).map(
          ([dependency, range]) => [dependency, range, names === m.devDependencies] as const,
        ),
      );

      return [
        ...(m.private === true ? [] : [{ file, reason: "public" as const }]),
        ...(m.version === "0.0.0" ? [] : [{ file, reason: "version" as const }]),
        ...(m.sideEffects === false ? [] : [{ file, reason: "sideEffects" as const }]),
        ...(m.scripts?.["typecheck"] === undefined ? [{ file, reason: "typecheck" as const }] : []),
        ...listed.flatMap(([dependency, range, dev]) => [
          ...(dependency.endsWith("-old") ? [{ file, reason: "today" as const, dependency }] : []),
          ...(range.startsWith("workspace:") &&
          !ours.has(dependency) &&
          !(dependency === DESIGN && DESIGN_TAKERS.has(m.name)) &&
          !(dependency === CONFIG && CONFIG_TAKERS.has(m.name)) &&
          !(dependency === QUALITY && dev)
            ? [{ file, reason: "outside" as const, dependency }]
            : []),
        ]),
      ];
    })
    .concat(frozenFaults(root));
};

if (import.meta.main) {
  const found = manifestFaults(process.argv[2] ?? join(import.meta.dirname, ".."));

  for (const fault of found) {
    console.error(
      `${fault.file}: ${REASONS[fault.reason]}${fault.dependency === undefined ? "" : `: ${fault.dependency}`}`,
    );
  }

  console.info(`lint:manifests: ${found.length} findings`);
  process.exitCode = found.length === 0 ? 0 : 1;
}
