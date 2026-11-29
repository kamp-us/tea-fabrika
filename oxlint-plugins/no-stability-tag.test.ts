// `fabrika/no-stability-tag`, E1 of the Effect-check sweep (no @stability tag until the first release, and each unstable Effect part is named once). Law 1 runs in process through
// oxlint's RuleTester on generated doc blocks and reads the exact text the fix writes. Law 2 lints
// planted files at their real paths with the repo's own `.oxlintrc.json`, so the scope is the
// config's: the four folders fire, the 16 files of pull request 1366 included, and every other path does not.
import { join } from "node:path";
import * as fc from "fast-check";
import { RuleTester } from "oxlint/plugins-dev";
import { describe, expect, it } from "vitest";
import { configText } from "./config.ts";
import { noStabilityTag } from "./no-stability-tag.ts";
import { plant } from "./plant.ts";

const RUNS = { seed: 119120, numRuns: 100 };

const CODE = "fabrika(no-stability-tag)";

// RuleTester runs each case at once, so a failure throws into fast-check, which shrinks it.
RuleTester.describe = (_name, fn) => fn();

RuleTester.it = (_name, fn) => fn();

const tester = new RuleTester({ cwd: import.meta.dirname });

const block = (lines: ReadonlyArray<string>): string =>
  ["/**", ...lines.map((l) => (l === "" ? " *" : ` * ${l}`)), " */"].join("\n");

/** The other tags a block may hold, in Effect's order, and the three values of the tag itself. */
const OTHERS = ["@deprecated use b", "@see b", "@category models"] as const;

/**
 * A block with the tag at any place among its other tags, or none. `expected` is the block as it
 * should read once the tag is gone: the description, then a blank line and the other tags when
 * there are any. A block whose only tag was this one must not keep a blank line above `*\/`.
 */
const model = fc
  .record({
    description: fc.array(fc.constantFrom("A planted export.", "More words here."), { minLength: 1, maxLength: 2 }),
    others: fc.subarray([...OTHERS]),
    value: fc.constantFrom("stable", "unstable", "experimental"),
    tagged: fc.boolean(),
    at: fc.nat(),
  })
  .map(({ description, others, value, tagged, at }) => {
    const tags: string[] = [...others];

    if (tagged) {
      tags.splice(at % (tags.length + 1), 0, `@stability ${value}`);
    }

    const join = (rest: ReadonlyArray<string>) => (rest.length > 0 ? ["", ...rest] : []);

    return {
      tagged,
      code: `${block([...description, ...join(tags)])}\nexport const a = 1;\n`,
      expected: `${block([...description, ...join(others)])}\nexport const a = 1;\n`,
    };
  });

describe("law 1: a @stability line is reported once, and the fix writes the block without it and without a blank line left above */", () => {
  it("for any block with the tag among any other tags, or none", () => {
    fc.assert(
      fc.property(model, ({ tagged, code, expected }) => {
        tester.run("no-stability-tag", noStabilityTag, {
          valid: tagged ? [{ code: expected, filename: "case.ts" }] : [{ code, filename: "case.ts" }],
          invalid: tagged
            ? [{ code, filename: "case.ts", errors: [{ message: /No @stability tag/ }], output: expected }]
            : [],
        });
      }),
      RUNS,
    );
  });

  // scenario: a tag on the opening line cannot be taken apart, so it is reported and left to a person;
  // a mention in the middle of a sentence is prose, not a tag, and passes.
  it.each([
    ["on the opening line", "/** @stability unstable */\nexport const a = 1;\n", true],
    [
      "named mid-sentence",
      "/**\n * A planted export that says @stability in prose.\n */\nexport const a = 1;\n",
      false,
    ],
  ])("scenario: a tag %s", (_name, code, reported) => {
    tester.run("no-stability-tag", noStabilityTag, {
      valid: reported ? [] : [{ code, filename: "case.ts" }],
      invalid: reported
        ? [{ code, filename: "case.ts", errors: [{ message: /Delete it by hand/ }], output: null }]
        : [],
    });
  });
});

// The 16 files of pull request 1366 (`gh pr diff 1366 --name-only`, 2026-11-15), which carried the
// tag until E60 deleted it and the config's "off" override for them.
const FORMERLY_OFF = [
  "next/packages/libfabrika/src/cloudflare/runtime.ts",
  "next/packages/libfabrika/src/gateway/Gateway.ts",
  "next/packages/libfabrika/src/ledger/LedgerTransactionSql.ts",
  "next/packages/libfabrika/src/ledger/Log.ts",
  "next/packages/libfabrika/src/ledger/Referee.ts",
  "next/packages/libfabrika/src/ledger/RefereeSql.ts",
  "next/packages/libfabrika/src/processes/ProcessManager.ts",
  "next/packages/libfabrika/src/processes/ProgramMail.ts",
  "next/packages/libfabrika/src/processes/ProgramMailLedger.ts",
  "next/packages/libfabrika/src/runtime/ProcessStore.ts",
  "next/packages/libfabrika/src/runtime/RecoveryStore.ts",
  "next/packages/libfabrika/src/runtime/RepliesSql.ts",
  "next/packages/libfabrika/src/runtime/Runner.ts",
  "next/packages/libfabrika/src/settings/Declarations.ts",
  "next/packages/libfabrika/src/settings/JsonSchema.ts",
  "next/packages/libfabrika/src/telemetry/Sink.ts",
] as const;

const IN_SCOPE = [
  "next/packages/libfabrika/src/access/Planted.ts",
  "next/packages/libfabrika/src/internal/planted.ts",
  "next/packages/libfabrika/src/transport/Planted.test.ts",
  "next/apps/fabrika/src/planted.ts",
  "next/programs/counter/src/planted.ts",
  ".agents/skills/lead/scripts/planted.ts",
  ".github/ci/planted.mjs",
] as const;

const OUTSIDE = ["packages/fabrika/src/planted.ts", "docs/tutorials/planted.ts", "stylelint.config.ts"] as const;

describe("law 2: with the real config the rule fires in next/, .agents/, .github/ci/ and oxlint-plugins/, and nowhere else", async () => {
  const body = `${block(["A planted export.", "", "@stability unstable", "@category models"])}\nexport const planted = 1;\n`;

  const linted = await plant(
    Object.fromEntries([...FORMERLY_OFF, ...IN_SCOPE, ...OUTSIDE].map((path) => [path, body])),
  );

  // `examples` runs every listed path once, so the seed cannot leave one out; the generated draws
  // come on top. Plant: an "off" override in .oxlintrc.json for ledger/Log.ts alone turns this red.
  it("fires on the tag line in each folder it covers, tests, internal/ and the 16 files of pull request 1366 included", () => {
    const paths = [...IN_SCOPE, ...FORMERLY_OFF];

    fc.assert(
      fc.property(fc.constantFrom(...paths), (path) => {
        expect(linted(CODE, path), path).toEqual([4]);
      }),
      { ...RUNS, numRuns: paths.length, examples: paths.map((path) => [path] as [string]) },
    );
  });

  // scenario: `plant` links the real oxlint-plugins/ folder into its temp home, so a planted file
  // there would be written into the repo. The fourth folder is read from the config's own block
  // instead. Plant: dropping "oxlint-plugins/**" from that block turns this red.
  it("scenario: the config's error block lists the oxlint-plugins/ folder", () => {
    const config = configText(join(import.meta.dirname, ".."));

    // The configs are split per package (@kalfa/quality/oxlint/config/base), so the folder's block is one of several that set the rule.
    const blocks = [
      ...config.matchAll(/"files":\s*\[([^\]]*)\],\s*"rules":\s*\{\s*"fabrika\/no-stability-tag":\s*"error"/g),
    ];

    expect(blocks.map((block) => block[1]).some((files) => files?.includes('"oxlint-plugins/**"'))).toBe(true);
  });

  it("stays silent on paths outside the four folders", () => {
    fc.assert(
      fc.property(fc.constantFrom(...OUTSIDE), (path) => {
        expect(linted(CODE, path), path).toEqual([]);
      }),
      { ...RUNS, numRuns: OUTSIDE.length, examples: OUTSIDE.map((path) => [path] as [string]) },
    );
  });
});
