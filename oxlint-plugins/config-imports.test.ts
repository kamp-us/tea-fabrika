// The patched code-graph's `configFiles` and `configImports` keys (kamp-us/demlik#1045): a file named in `configFiles`,
// directly in a library's package root, may import a library whose type `configImports` lists, with no B12 or B19
// finding. Every other import, and every file anywhere else, `src/` included, is judged as before, and an unknown type
// name in `configImports` refuses the rules file. These laws run the real tool on planted trees, as layers.test.ts does,
// so the allowance is seen to hold and to stay narrow before `boundary-rules.json` trusts it. Plants are in the commit
// body.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Schema } from "effect";
import { afterAll, expect } from "vitest";

const bin = resolve(import.meta.dirname, "..", "node_modules", ".bin", "code-graph");

const RUNS = runsFor({ fast: 12, full: 40 });

/** The cases a property drew: the mutation box caps a property's count to `MUTATE_RUNS`. */
const capped = (runs: number) => Math.min(runs, Number(process.env.MUTATE_RUNS) || runs);

const CONFIG_FILES = ["vitest.config.ts", "vitest.setup.ts", "oxlint.config.ts"] as const;

/** Where the importing file sits in library `a`: its package root, or under `src/`. */
const Place = Schema.Literals(["root", "src"]);

/** The file's name: one of the config names, or a plain module name. */
const Name = Schema.Literals([...CONFIG_FILES, "index.ts", "settings.ts"]);

/** The library it imports: the shared test settings, or another library. */
const Target = Schema.Literals(["quality", "other"]);

/** How it imports it: by package name, or by a relative path across the workspace. */
const Specifier = Schema.Literals(["package", "relative"]);

const LIBRARIES = ["a", "quality", "other"] as const;

const RULES = {
  libraryTypes: Object.fromEntries(LIBRARIES.map((name) => [name, { imports: [], pure: false }])),
  libraries: Object.fromEntries(LIBRARIES.map((name) => [`libs/${name}`, name])),
  libraryRoots: ["libs"],
  acrossDeployables: ["relative-import-crosses-workspace"],
  configFiles: [...CONFIG_FILES],
  configImports: ["quality"],
};

const Report = Schema.Struct({
  scopes: Schema.Array(
    Schema.Struct({ violations: Schema.Array(Schema.Struct({ from: Schema.String, kind: Schema.String })) }),
  ),
});

const readReport = Schema.decodeUnknownSync(Schema.fromJsonString(Report));

/** Plants a three-library workspace with `file` in library `a`, and runs `--boundaries --json` on it with `rules`. */
const run = (file: { readonly path: string; readonly text: string }, rules: object) => {
  const root = mkdtempSync(join(tmpdir(), "config-imports-"));

  try {
    const write = (path: string, text: string) => {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    };

    write("pnpm-workspace.yaml", "packages:\n  - libs/*\n");
    write("package.json", JSON.stringify({ name: "root", private: true }));
    write("tsconfig.json", JSON.stringify({ compilerOptions: { module: "nodenext", noEmit: true } }));

    for (const name of LIBRARIES) {
      write(
        `libs/${name}/package.json`,
        JSON.stringify({
          name: `@x/${name}`,
          version: "0.0.0",
          private: true,
          type: "module",
          exports: { ".": "./src/index.ts" },
        }),
      );
      write(`libs/${name}/src/index.ts`, `export const ${name} = 1;\n`);
    }

    write(file.path, file.text);
    write("rules.json", JSON.stringify(rules));

    return spawnSync(bin, [".", "--boundaries", "--json", "--boundary-rules", "rules.json"], {
      cwd: root,
      encoding: "utf8",
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

const cg1 = { cases: 0, kinds: new Set<string>() };

it.prop(
  "CG1: an import is free of boundary findings only from a config file in a library's package root to a library whose type configImports lists",
  { place: Place, name: Name, target: Target, specifier: Specifier },
  ({ place, name, target, specifier }) => {
    cg1.cases++;
    const path = place === "root" ? `libs/a/${name}` : `libs/a/src/${name}`;

    const from =
      specifier === "package" ? `@x/${target}` : `${place === "root" ? ".." : "../.."}/${target}/src/index.ts`;

    const result = run(
      { path, text: `import { ${target} } from "${from}";\nexport const probe = ${target};\n` },
      RULES,
    );

    expect(result.status, result.stderr).toBe(0);

    const findings = readReport(result.stdout).scopes.flatMap((scope) =>
      scope.violations.filter((v) => v.from === path),
    );

    const free = place === "root" && (CONFIG_FILES as ReadonlyArray<string>).includes(name) && target === "quality";
    cg1.kinds.add(`${free ? "free" : "judged"}-${specifier}`);
    expect(findings, `${path} importing ${from}`).toEqual(
      free
        ? []
        : [{ from: path, kind: specifier === "package" ? "library-imports-up" : "relative-import-crosses-workspace" }],
    );
  },
  { arbitrary: { seed: 119120, runs: RUNS, size: 30 } },
);

// pinned: the four cases the owner's yes names, each as a fixed tree, so none hangs on a draw.
it("pinned: src/ and nested config files are judged, a root config may take only the configImports type", () => {
  const findingsOf = (path: string, from: string) =>
    readReport(
      run({ path, text: `import { x } from "${from}";\nexport const probe = x;\n` }, RULES).stdout,
    ).scopes.flatMap((scope) => scope.violations.filter((v) => v.from === path).map((v) => v.kind));

  expect(findingsOf("libs/a/src/settings.ts", "@x/quality"), "a src/ file").toEqual(["library-imports-up"]);
  expect(findingsOf("libs/a/src/vitest.config.ts", "@x/quality"), "a nested config").toEqual(["library-imports-up"]);
  expect(findingsOf("libs/a/vitest.config.ts", "@x/other"), "another library").toEqual(["library-imports-up"]);
  expect(findingsOf("libs/a/vitest.config.ts", "@x/quality"), "the shared settings").toEqual([]);
});

it("pinned: an unknown type name in configImports refuses the rules file with exit 2", () => {
  const result = run(
    { path: "libs/a/vitest.config.ts", text: 'import { quality } from "@x/quality";\nexport const probe = quality;\n' },
    { ...RULES, configImports: ["quality", "nonesuch"] },
  );

  expect(result.status).toBe(2);
});

afterAll(() => {
  expect(cg1.cases).toBe(capped(RUNS));

  if (cg1.cases === RUNS) {
    expect([...cg1.kinds].toSorted()).toEqual(["free-package", "free-relative", "judged-package", "judged-relative"]);
  }
});
