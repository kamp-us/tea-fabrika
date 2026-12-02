import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, expect, it } from "@effect/vitest";
import { inject } from "vitest";
import { provided } from "../vitest/RunFolder.ts";
import { nodeEdge, runBoundaries } from "./bin.ts";

const repo = new URL("../../../../", import.meta.url);
const args = [".", "--boundaries", "--ci", "--boundary-rules"];
const local = "kalfa/telemetry/boundary-rules.json";
const ledger = "boundary-ledger.json";
const b11 = (name: string) => ({
  scope: "kalfa",
  kind: "library-undeclared",
  from: `kalfa/${name}`,
  to: null,
  specifier: name,
});
const b19Specifier = "../../fabrika-design/src/index.ts";
const cases = [
  { name: "pass", expected: [], files: {} },
  {
    name: "B11",
    expected: [b11("boundary-proof-undeclared")],
    files: {
      "kalfa/boundary-proof-undeclared/package.json": '{"name":"@kalfa/boundary-proof-undeclared","private":true}',
    },
  },
  {
    name: "B12",
    expected: [
      {
        scope: "kalfa/telemetry",
        kind: "library-imports-up",
        from: "kalfa/telemetry/src/boundary-proof.ts",
        to: "kalfa/diagnostics",
        specifier: "@kalfa/diagnostics",
      },
    ],
    files: {
      "kalfa/telemetry/src/boundary-proof.ts": 'import "@kalfa/diagnostics";\n',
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
const sorted = (facts: unknown[]) => facts.toSorted((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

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

function prepare() {
  const temp = mkdtempSync(join(provided(inject("runFolder")), "boundary-parity-"));
  const cwd = join(temp, "checkout");
  must(repo, "git", ["clone", "--shared", "--quiet", "--", ".", cwd]);
  const head = must(cwd, "git", ["rev-parse", "HEAD"]);
  expect(head).toBe(must(repo, "git", ["rev-parse", "HEAD"]));
  // Reuse this checkout's installed tools without touching the store or the test's isolated home.
  for (const dep of ["node_modules", "kalfa/quality/node_modules"]) {
    symlinkSync(fileURLToPath(new URL(dep, repo)), join(cwd, dep), "dir");
  }
  console.log(`parity checkout ${head.trim()}`);
  const root = JSON.parse(readFileSync(join(cwd, "boundary-rules.json"), "utf8"));
  const expectedRules = {
    ...root,
    libraries: { ...root.libraries, "kalfa/telemetry": "kalfa-telemetry" },
    libraryTypes: { ...root.libraryTypes, "kalfa-telemetry": { imports: [], pure: false } },
  };
  const ledgerPath = join(cwd, ledger);
  const initialLedger = existsSync(ledgerPath) ? readFileSync(ledgerPath, "utf8") : undefined;
  const restoreLedger = () =>
    initialLedger === undefined ? rmSync(ledgerPath, { force: true }) : writeFileSync(ledgerPath, initialLedger);
  return { cwd, temp, root, expectedRules, restoreLedger };
}

let checkout: ReturnType<typeof prepare>;
beforeAll(() => {
  checkout = prepare();
});

it.each(cases)("pinned: only Code Graph decides imports ($name)", ({ name, expected, files }) => {
  const { cwd, temp, root, expectedRules, restoreLedger } = checkout;
  const native = join(cwd, "node_modules/.bin/code-graph");
  const reference = join(temp, "reference.json");
  const captured = join(temp, "captured.json");
  try {
    const negative = name === "no Telemetry declaration";
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), text);
      must(cwd, "git", ["add", "--", path]);
    }
    if (negative) rmSync(join(cwd, local));
    writeFileSync(reference, JSON.stringify(negative ? root : expectedRules));
    restoreLedger();
    const actual = run(cwd, "pnpm", ["lint:boundaries"]);
    const status = expected.length === 0 ? 0 : 1;
    expect(actual.status, `${name}: ${actual.stdout}${actual.stderr}`).toBe(status);
    restoreLedger();
    const direct = run(cwd, native, [...args, reference]);
    expect(direct.status, name).toBe(status);
    expect(diagnosticLines(`${actual.stdout}\n${actual.stderr}`), name).toEqual(
      diagnosticLines(`${direct.stdout}\n${direct.stderr}`),
    );
    expect(diagnosticLines(direct.stdout), name).toHaveLength(expected.length);

    expect(
      runBoundaries(cwd, {
        ...nodeEdge,
        command: (file, argv, options) => {
          if (file === "pnpm") return nodeEdge.command(file, argv, options);
          writeFileSync(captured, readFileSync(argv[4] ?? "", "utf8"));
          return { status: 0 };
        },
      }),
      name,
    ).toBe(0);
    const inspect = (path: string) => {
      restoreLedger();
      const result = run(cwd, native, [...args, path, "--json"]);
      expect(result.status, `${name}: ${result.stdout}${result.stderr}`).toBe(status);
      const { passed, scopesChecked, unrecorded, pruned } = JSON.parse(result.stdout);
      return { passed, scopesChecked, unrecorded: sorted(unrecorded), pruned: sorted(pruned) };
    };
    const measured = inspect(captured);
    expect(measured, name).toEqual(inspect(reference));
    expect(measured, name).toMatchObject({ passed: status === 0, unrecorded: expected, pruned: [] });
    console.log(name, JSON.stringify(measured));
  } finally {
    for (const path of Object.keys(files)) must(cwd, "git", ["rm", "--force", "--", path]);
    if (name === "no Telemetry declaration") must(cwd, "git", ["restore", "--", local]);
  }
});
