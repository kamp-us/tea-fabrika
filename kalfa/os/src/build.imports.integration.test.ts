import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { expect, it } from "@effect/vitest";

const root = join(import.meta.dirname, "..");
const oxlint = join(root, "../../node_modules/.bin/oxlint");

interface Diagnostic {
  readonly code: string;
  readonly severity: string;
  readonly filename: string;
  readonly labels: ReadonlyArray<{ readonly span: { readonly line: number } }>;
}

/** One file to lint: the lines the rule accepts, then the lines it refuses. */
interface Probe {
  readonly name: string;
  readonly green: ReadonlyArray<string>;
  readonly red: ReadonlyArray<string>;
}

const both = (names: ReadonlyArray<string>) => names.flatMap((name) => [`node:${name}`, name]);

const covered = both(["fs", "path", "crypto", "fs/promises", "path/posix", "path/win32"]);
const refused = [
  ...covered.map((name) => `import "${name}";`),
  ...both(["fs"]).flatMap((name, i) => [
    `import { readFileSync as named${i} } from "${name}";`,
    `import default${i} from "${name}";`,
    `import * as space${i} from "${name}";`,
    `import type { Stats as Type${i} } from "${name}";`,
    `import equals${i} = require("${name}");`,
    `export { readFileSync as again${i} } from "${name}";`,
    `export * from "${name}";`,
    `export * as all${i} from "${name}";`,
    `await import("${name}");`,
  ]),
];
const accepted = [
  "effect",
  "effect/crypto",
  "esbuild",
  "node:module",
  "node:url",
  "node:os",
  "node:util",
  "./fs.ts",
  "fs-extra",
].map((name) => `import "${name}";`);

/** Lints the probes under the package's real overrides and checks the exact lines refused in each. */
const check = (probes: ReadonlyArray<Probe>) => {
  using folder = mkdtempDisposableSync(join(tmpdir(), "os-imports-"));
  const config = join(folder.path, ".oxlintrc.json");
  // The probes import names they never use, so only that default rule is off.
  writeFileSync(
    config,
    JSON.stringify({
      extends: [join(root, ".oxlintrc.json")],
      rules: { "no-unused-vars": "off" },
    }),
  );
  const files = probes.map(({ name, green, red }) => {
    const file = join(folder.path, "src", name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, [...green, ...red].join("\n"));
    return file;
  });

  const run = spawnSync(oxlint, ["-c", config, "-f", "json", ...files], { encoding: "utf8" });
  expect(run.error).toBeUndefined();
  const output: { readonly diagnostics: ReadonlyArray<Diagnostic> } = JSON.parse(run.stdout);
  const found = output.diagnostics.map((d) => {
    expect(d.code).toBe("eslint(no-restricted-imports)");
    expect(d.severity).toBe("error");
    return `${d.filename.split("/src/").at(-1)}:${d.labels[0]?.span.line}`;
  });
  const wanted = probes.flatMap(({ name, green, red }) =>
    red.map((_, i) => `${name}:${green.length + i + 1}`),
  );
  expect(found.toSorted()).toEqual(wanted.toSorted());
};

const ordinary = [
  "build.ts",
  "build-cache.ts",
  "build-new.ts",
  "BuildError.ts",
  "Installed.ts",
  "version.ts",
];

it("I1 vector: ordinary build files refuse every fs, path and crypto import", () => {
  check(ordinary.map((name) => ({ name, green: accepted, red: refused })));
});

const adapters = [
  {
    name: "build-sync.ts",
    module: "fs",
    owns: ["existsSync", "readFileSync", "readdirSync", "realpathSync", "statSync"],
    lacks: ["rmSync", "writeFileSync"],
  },
  {
    name: "build-external.ts",
    module: "fs",
    owns: ["statSync"],
    lacks: ["existsSync", "readFileSync", "readdirSync", "realpathSync"],
  },
  {
    name: "build-output.ts",
    module: "fs/promises",
    owns: ["cp"],
    lacks: ["rm", "readFile", "stat"],
  },
];

it("I2 vector: each adapter imports only its own names", () => {
  check(
    adapters.map(({ name, module, owns, lacks }) => {
      const line = (from: string, i: number) => (item: string) =>
        `import { ${item} as ${item}${i} } from "${from}";`;
      return {
        name,
        green: [...accepted, ...both([module]).flatMap((from, i) => owns.map(line(from, i)))],
        red: [
          ...both([module]).flatMap((from, i) => [
            ...lacks.map(line(from, i)),
            `import default${i} from "${from}";`,
            `import * as space${i} from "${from}";`,
          ]),
          ...both(["path", "crypto"]).map((from) => `import "${from}";`),
        ],
      };
    }),
  );
});

it("I3 vector: the rule stops at the build files, their tests and test support stay free", () => {
  const neighbors = [
    "Mini.ts",
    "InterpreterBuild.ts",
    "build.test.ts",
    "build-x.test.ts",
    "build-x.test-support.ts",
  ];
  // One ordinary file with the same text proves that the rule ran.
  check([
    { name: "build-x.ts", green: [], red: refused },
    ...neighbors.map((name) => ({ name, green: refused, red: [] })),
  ]);
});

// What the language offers that runs none of a program's own code. Everything else in it is refused, a function it does not have yet among them.
const plain = [
  "actorOf",
  "afterResult",
  "importPath",
  "isName",
  "LineHost",
  "mentions",
  "needsOf",
  "openPrompt",
  "ProgramSelection",
  "read",
  "rowOf",
  "Step",
  "tooRare",
  "unserved",
  "Use",
];
const checks = [
  "cannotAnswer",
  "check",
  "checkArgs",
  "checkGiven",
  "checkPaths",
  "checkScript",
  "checkStart",
  "inspectScript",
  "notThereYet",
  "serves",
  "typeText",
  "usesOf",
  "valueText",
];
const language = "@kalfa/fabsh";

it("I4 vector: only Checked.ts takes what runs a program's plain checks from the language, in every file and folder of the package", () => {
  const green = [
    ...plain.map((name) => `import { ${name} } from "${language}";`),
    ...checks.map((name) => `import type { ${name} as ${name}Type } from "${language}";`),
    `import { type check as inline } from "${language}";`,
    `import { Preferences } from "${language}/terminal";`,
  ];
  const red = [
    ...checks.map((name) => `import { ${name} } from "${language}";`),
    `import * as all from "${language}";`,
    `import whole from "${language}";`,
    `export { check as again } from "${language}";`,
    `export * from "${language}";`,
  ];
  const files = [
    ...ordinary,
    ...adapters.map(({ name }) => name),
    "Any.ts",
    "deep/Any.ts",
    "deep/er/Any.ts",
    "Project.ts",
    "ProjectStart.ts",
    "Start.ts",
    "StartFile.ts",
  ];
  check([
    ...files.map((name) => ({ name, green, red })),
    ...["Checked.ts", "Any.test.ts", "deep/Any.test-support.ts"].map((name) => ({
      name,
      green: [...green, ...red],
      red: [],
    })),
  ]);
});
