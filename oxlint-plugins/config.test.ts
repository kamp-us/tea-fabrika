// T2498: the lint config is code (`oxlint.config.ts`), and the readers that need its blocks as written
// (plant.ts, one-rule.test-support.ts, tracked-text.ts, anti-slop.ts's base read) take its value from
// config.ts as JSON text. These laws hold that reading: any value a config file exports comes back
// whole, a file Node cannot run throws and never reads as an empty config, and the repo's own config
// reads as the blocks oxlint itself prints.
//
// Each law was planted once (config.ts broken, the law seen red), then undone. The plants are in the
// commit that adds this file.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { afterAll, expect, it } from "vitest";
import { CONFIG, configText, configTextAt } from "./config.ts";

const ROOT = join(import.meta.dirname, "..");

const home = mkdtempSync(join(tmpdir(), "config-law-"));

afterAll(() => rmSync(home, { recursive: true, force: true }));

let made = 0;

/** Writes `code` as a config file of its own folder and answers its path. */
const file = (code: string): string => {
  made += 1;
  const path = join(home, `${made}-${CONFIG}`);
  writeFileSync(path, code);

  return path;
};

/** A value a config may export: JSON with nested blocks, strings with quotes, slashes and globs. */
const value = fc.jsonValue({ maxDepth: 4 });

const RUNS = 12;

// Plant: configTextAt answered `"{}"` for every file: red, the drawn value did not come back.
it("C1: the value a config file exports by default comes back as its JSON text, whole", () => {
  let drawn = 0;

  fc.assert(
    fc.property(value, fc.boolean(), (exported, typed) => {
      drawn += 1;

      const code = typed
        ? `import type { OxlintConfig } from "oxlint";\nexport default ${JSON.stringify(exported)} as unknown as OxlintConfig;\n`
        : `export default ${JSON.stringify(exported)};\n`;

      expect(JSON.parse(configTextAt(file(code)))).toEqual(exported);
    }),
    { seed: 119120, numRuns: RUNS },
  );

  expect(drawn).toBe(RUNS);
});

// Plant: configTextAt dropped its exit-status check: red, a throwing file and a file with a syntax
// error read as text (the empty string) instead of throwing.
it("C2: a config file Node cannot run throws, and never reads as an empty config", () => {
  const name = fc.stringMatching(/^[a-z]{1,8}$/);

  const broken = fc.oneof(
    fc.record({
      kind: fc.constant("throws"),
      code: fc.string().map((s) => `throw new Error(${JSON.stringify(s)});\n`),
    }),
    fc.record({ kind: fc.constant("unparsed"), code: value.map((v) => `export default ${JSON.stringify(v)}}}\n`) }),
    fc.record({
      kind: fc.constant("missing import"),
      code: name.map((n) => `import "./${n}-missing.ts";\nexport default {};\n`),
    }),
  );

  const kinds = new Set<string>();
  let drawn = 0;

  fc.assert(
    fc.property(broken, ({ kind, code }) => {
      drawn += 1;
      kinds.add(kind);
      expect(() => configTextAt(file(code))).toThrow(/could not run/);
    }),
    { seed: 119120, numRuns: RUNS },
  );

  expect(drawn).toBe(RUNS);
  expect([...kinds].toSorted()).toEqual(["missing import", "throws", "unparsed"]);
});

// Plant: configText read the root's `package.json` in place of its config: red, the blocks differ
// from oxlint's own reading.
it("scenario: C3, the repo's own config reads as the blocks oxlint prints for it", () => {
  const printed = spawnSync(
    join(ROOT, "node_modules", ".bin", "oxlint"),
    [`--config=${join(ROOT, CONFIG)}`, "--print-config"],
    {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 2 ** 28,
    },
  );

  const oxlint: { readonly overrides: ReadonlyArray<{ readonly files: ReadonlyArray<string> }> } = JSON.parse(
    printed.stdout,
  );

  const read: { readonly overrides: ReadonlyArray<{ readonly files: ReadonlyArray<string> }> } = JSON.parse(
    configText(ROOT),
  );

  expect(read.overrides.map((block) => block.files)).toEqual(oxlint.overrides.map((block) => block.files));
});
