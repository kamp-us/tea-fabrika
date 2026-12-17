import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "@effect/vitest";
import { inject } from "vitest";

import { provided } from "../vitest/RunFolder.ts";
import { nodeEdge, runBoundaries } from "./bin.ts";

const entry = fileURLToPath(new URL("./bin.ts", import.meta.url));
const native = fileURLToPath(new URL("../../../../node_modules/.bin/code-graph", import.meta.url));
const args = [".", "--boundaries", "--ci", "--boundary-rules"];
const local = "kalfa/telemetry/boundary-rules.json";
const ledger = "boundary-ledger.json";
const telemetrySource = "kalfa/telemetry/src/boundary-proof.ts";
const root = {
  libraries: {
    "kalfa/diagnostics": "kalfa-diagnostics",
    "kalfa/ledger": "kalfa-ledger",
    "packages/fabrika": "library",
    "packages/fabrika-design": "design",
  },
  libraryTypes: {
    "kalfa-diagnostics": { imports: [], pure: false },
    "kalfa-ledger": { imports: [], pure: false },
    library: { imports: ["design"], pure: false },
    design: { imports: [], pure: false },
  },
  libraryRoots: ["kalfa", "packages"],
  acrossDeployables: ["relative-import-crosses-workspace"],
};
const withTelemetry = {
  ...root,
  libraries: { ...root.libraries, "kalfa/telemetry": "kalfa-telemetry" },
  libraryTypes: {
    ...root.libraryTypes,
    "kalfa-telemetry": { imports: ["kalfa-ledger"], pure: false },
  },
};
const manifest = (name: string) =>
  JSON.stringify({ name, private: true, exports: "./src/index.ts" });
const workspace = {
  "package.json": JSON.stringify({
    name: "boundary-proof",
    private: true,
    scripts: { "lint:boundaries": `node ${JSON.stringify(entry)}` },
  }),
  "pnpm-workspace.yaml": "packages:\n  - 'kalfa/*'\n  - 'packages/*'\n",
  "tsconfig.json": JSON.stringify({
    compilerOptions: { module: "NodeNext", moduleResolution: "NodeNext" },
  }),
  "boundary-rules.json": JSON.stringify(root),
  "kalfa/diagnostics/package.json": manifest("@kalfa/diagnostics"),
  "kalfa/diagnostics/src/index.ts": "export const diagnostic = 'diagnostic';\n",
  "kalfa/ledger/package.json": manifest("@kalfa/ledger"),
  "kalfa/ledger/src/index.ts": "export const ledger = 'ledger';\n",
  "kalfa/telemetry/package.json": manifest("@kalfa/telemetry"),
  "kalfa/telemetry/src/index.ts": "export {};\n",
  "packages/fabrika/package.json": manifest("@kampus/fabrika"),
  "packages/fabrika/src/index.ts": "export {};\n",
  "packages/fabrika-design/package.json": manifest("@kampus/fabrika-design"),
  "packages/fabrika-design/src/index.ts": "export type Theme = string;\n",
};
const b11 = (name: string) => ({
  scope: "kalfa",
  kind: "library-undeclared",
  from: `kalfa/${name}`,
  to: null,
  specifier: name,
});
const b19Specifier = "../../fabrika-design/src/index.ts";
const cases = [
  {
    name: "allowed Ledger import",
    expected: [],
    files: { [telemetrySource]: 'import "@kalfa/ledger";\n' },
  },
  {
    name: "B11",
    expected: [b11("boundary-proof-undeclared")],
    files: {
      "kalfa/boundary-proof-undeclared/package.json":
        '{"name":"@kalfa/boundary-proof-undeclared","private":true}',
    },
  },
  {
    name: "B12",
    expected: [
      {
        scope: "kalfa/telemetry",
        kind: "library-imports-up",
        from: telemetrySource,
        to: "kalfa/diagnostics",
        specifier: "@kalfa/diagnostics",
      },
    ],
    files: {
      [telemetrySource]: 'import "@kalfa/diagnostics";\n',
    },
  },
  {
    name: "B19",
    expected: [
      {
        scope: "packages/fabrika",
        kind: "relative-import-crosses-workspace",
        from: "packages/fabrika/src/boundary-proof.ts",
        to: "packages/fabrika-design",
        specifier: b19Specifier,
      },
    ],
    files: {
      "packages/fabrika/src/boundary-proof.ts": `import type { Theme } from ${JSON.stringify(b19Specifier)};\nexport type BoundaryProof = Theme;\n`,
    },
  },
  { name: "no Telemetry declaration", expected: [b11("telemetry")], files: {} },
];

const diagnosticLines = (text: string) =>
  text
    .split("\n")
    .filter((line) => /\bB\d+ [a-z-]+  /.test(line))
    .toSorted();
const sorted = (facts: unknown[]) =>
  facts.toSorted((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

const run = (folder: string | URL, file: string, argv: string[]) => {
  const result = spawnSync(file, argv, { cwd: folder, encoding: "utf8" });
  expect(result.error, `${file} ${argv.join(" ")}`).toBeUndefined();
  expect(result.signal).toBeNull();
  return result;
};
const must = (folder: string | URL, file: string, argv: string[]) => {
  const result = run(folder, file, argv);
  expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
  return result.stdout;
};

it.each(cases)("pinned: only Code Graph decides imports ($name)", ({ name, expected, files }) => {
  const temp = mkdtempSync(join(provided(inject("runFolder")), "boundary-parity-"));
  const cwd = join(temp, "workspace");
  const reference = join(temp, "reference.json");
  const captured = join(temp, "captured.json");
  const declared = name !== "no Telemetry declaration";
  const declaration = declared
    ? { [local]: '{"type":"kalfa-telemetry","imports":["kalfa-ledger"],"pure":false}' }
    : {};
  for (const [path, text] of Object.entries({ ...workspace, ...declaration, ...files })) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }
  must(cwd, "git", ["init", "--quiet"]);
  must(cwd, "git", ["add", "--", "."]);
  const tools = join(cwd, "node_modules/.bin");
  mkdirSync(tools, { recursive: true });
  symlinkSync(native, join(tools, "code-graph"));

  const expectedRules = declared ? withTelemetry : root;
  writeFileSync(reference, JSON.stringify(expectedRules));
  const restoreLedger = () => rmSync(join(cwd, ledger), { force: true });
  const actual = run(cwd, "pnpm", ["lint:boundaries"]);
  const status = expected.length === 0 ? 0 : 1;
  expect(actual.status, `${name}: ${actual.stdout}${actual.stderr}`).toBe(status);
  restoreLedger();
  const direct = run(cwd, native, [...args, reference]);
  expect(direct.status, `${name}: ${direct.stdout}${direct.stderr}`).toBe(status);
  expect(diagnosticLines(`${actual.stdout}\n${actual.stderr}`), name).toEqual(
    diagnosticLines(`${direct.stdout}\n${direct.stderr}`),
  );
  expect(diagnosticLines(direct.stdout), name).toHaveLength(expected.length);

  expect(
    runBoundaries(cwd, {
      ...nodeEdge,
      command: (file, argv, options) => {
        if (file !== "code-graph") return nodeEdge.command(file, argv, options);
        writeFileSync(captured, readFileSync(argv[4] ?? "", "utf8"));
        return { status: 0 };
      },
    }),
    name,
  ).toBe(0);
  expect(JSON.parse(readFileSync(captured, "utf8")), `${name}: assembled rules`).toEqual(
    expectedRules,
  );
  const inspect = (path: string) => {
    restoreLedger();
    const result = run(cwd, native, [...args, path, "--json"]);
    expect(result.status, `${name}: ${result.stdout}${result.stderr}`).toBe(status);
    const { passed, scopesChecked, unrecorded, pruned } = JSON.parse(result.stdout);
    return { passed, scopesChecked, unrecorded: sorted(unrecorded), pruned: sorted(pruned) };
  };
  const measured = inspect(captured);
  expect(measured, name).toEqual(inspect(reference));
  expect(measured, name).toEqual({
    passed: status === 0,
    scopesChecked: declared ? 7 : 6,
    unrecorded: expected,
    pruned: [],
  });
  console.log(name, JSON.stringify(measured));
});
