// Ticket 737, G1 and G3. next/ decodes input with Effect Schema (next/ follows Effect's code style and doc comments), so oxlint's own
// `no-restricted-properties` reports a bare `JSON.parse` there. It blocks in every folder at zero
// (a new rule turns on where its breaks are at zero), and since ticket 909 a wrong service ID blocks too (an old lint break is fixed, never kept in a list). The fixtures are the
// rule's inputs (a lint rule's planted lines are its test inputs, and they stay); the replay reads the tree.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Array as Arr, pipe, Record as Rec } from "effect";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { rootConfig } from "./config.ts";
import { plant } from "./plant.ts";

const CODE = "eslint(no-restricted-properties)";

const ID = "fabrika(service-id)";

const root = resolve(import.meta.dirname, "..");

const word = fc.stringMatching(/^[a-z]{2,6}$/);

/** A file of numbered lines, and the lines the rule must fire on. */
const file = (lines: ReadonlyArray<readonly [string, boolean]>) => ({
  text: `${pipe(
    lines,
    Arr.map(([line]) => line),
    Arr.join("\n"),
  )}\n`,
  fires: Arr.flatMap(lines, ([, fires], i) => (fires ? [i + 1] : [])),
});

describe("T737 G1 a bare JSON.parse in next/ is reported", () => {
  it("fires on the parse forms oxlint resolves, and on nothing else or outside next/", () =>
    fc.assert(
      fc.asyncProperty(fc.record({ name: word.map((w) => `v${w}`), text: fc.json() }), async ({ name, text }) => {
        const body = (inside: boolean) =>
          file([
            [`export const ${name} = JSON.parse(${JSON.stringify(text)});`, inside],
            [`export const computed = JSON["parse"](${JSON.stringify(text)});`, inside],
            [`export const optional = JSON?.parse(${JSON.stringify(text)});`, inside],
            [`export const reference = JSON.parse;`, inside],
            ["export const { parse } = JSON;", inside],
            // Not a parse of JSON: another object's parse, a comment, a string, a type, a stringify.
            [`export const other = { parse: (s: string) => s }.parse(${JSON.stringify(text)});`, false],
            ["// JSON.parse in a comment", false],
            ['export const quoted = "JSON.parse(x)";', false],
            ["export type Parse = typeof JSON.parse;", false],
            [`export const out = JSON.stringify(${JSON.stringify(text)});`, false],
            // A documented miss: an alias of JSON is not followed.
            [`const J = JSON;`, false],
            [`export const aliased = J.parse(${JSON.stringify(text)});`, false],
          ]);

        const shadow = (inside: boolean) =>
          file([
            // A documented false alarm: oxlint's rule does not read scope, so a local JSON fires too.
            ["const JSON = { parse: (s: string) => s };", false],
            ['export const local = JSON.parse("x");', inside],
          ]);

        const files = {
          "next/packages/libfabrika/src/transport/Probe.ts": body(true),
          "next/apps/fabrika/src/probe.test.ts": body(true),
          "next/packages/libfabrika/src/transport/Shadow.ts": shadow(true),
          "packages/fabrika/src/probe.ts": body(false),
          // Not under `oxlint-plugins/`: the planted folder links that one to the real folder.
          "scripts/probe.ts": body(false),
        };

        const linted = await plant(Rec.fromEntries(Arr.map(Rec.toEntries(files), ([path, f]) => [path, f.text])));

        for (const [path, f] of Rec.toEntries(files)) {
          expect(linted(CODE, path), path).toEqual(f.fires);
        }
      }),
      { seed: 119120, numRuns: 4 },
    ));

  it("scenario: replayed over the plan's decode sites, no bare JSON.parse is left in them", () => {
    const sites = [
      "next/packages/libfabrika/src/transport/Hello.ts",
      "next/packages/libfabrika/src/transport/Connection.ts",
      "next/packages/libfabrika/src/runtime/Program.ts",
      "next/apps/fabrika/src/runtime.ts",
    ];

    const ran = spawnSync(
      join(root, "node_modules/.bin/oxlint"),
      [`--config=${rootConfig(root)}`, "--disable-nested-config", "--no-ignore", "--format=json", ...sites],
      { cwd: root, encoding: "utf8", maxBuffer: 2 ** 30, timeout: 120_000 },
    );

    const report: {
      readonly diagnostics: ReadonlyArray<{ readonly code?: string; readonly filename: string }>;
    } = JSON.parse(ran.stdout);

    expect(
      pipe(
        report.diagnostics,
        Arr.filter((d) => d.code === CODE),
        Arr.map((d) => d.filename),
      ),
    ).toEqual([]);
  });
});

/**
 * Runs `pnpm lint`'s oxlint step on planted files inside next/, as the repo runs it. The library's
 * manifest is planted beside them, so `fabrika/package-deps` (p65) finds each file in its package and
 * the count is the planted faults' own.
 */
const lint = (files: Readonly<Record<string, string>>, args: ReadonlyArray<string>) => {
  const dir = realpathSync(mkdtempSync(join(root, "next", ".decode-lint-")));

  try {
    mkdirSync(join(dir, "next/packages/libfabrika"), { recursive: true });
    writeFileSync(
      join(dir, "next/packages/libfabrika/package.json"),
      JSON.stringify({ name: "@kampus/libfabrika", dependencies: { effect: "catalog:" } }),
    );

    for (const [path, text] of Rec.toEntries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }

    const ran = spawnSync(process.execPath, [join(root, "oxlint-plugins/lint.ts"), ...args, ...Rec.keys(files)], {
      cwd: dir,
      encoding: "utf8",
      timeout: 60_000,
    });

    expect(ran.error).toBeUndefined();

    return ran;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** One libfabrika file as the lint runner sees it: a service with a wrong or right ID, and a parse or none. */
const probe = ({
  parse,
  id,
  blocking,
}: {
  readonly parse: boolean;
  readonly id: string | null;
  readonly blocking: boolean;
}) =>
  `${Arr.join(
    [
      'import { Context } from "effect";',
      "",
      `export class Probe extends Context.Service<Probe, { readonly n: number }>()("${id ?? "@kampus/libfabrika/runtime/Probe"}") {}`,
      "",
      `export const read = (text: string): string => ${parse ? "JSON.parse(text)" : "text"};`,
      ...(blocking ? ["", "debugger;"] : []),
    ],
    "\n",
  )}\n`;

const PROBE = "next/packages/libfabrika/src/runtime/Probe.ts";

// T930 L9: the planted folder has no warn line, so it is at zero and a bare JSON.parse blocks there
// (a lint rule blocks wherever its code is clean), beside a wrong service ID, which blocks since ticket 909.
describe("T737 G3, T909 and T930 L9: a bare JSON.parse in a clean folder and a wrong service ID both block", () => {
  // The cases are the eight combinations of a parse, a wrong ID and another blocking fire (the ID's word is the one draw besides), and each run starts the
  // real lint runner, 0.5 s. A law of all eight took 32 runs and 32 s in CI, four draws of each combination, so it is two laws by the parse: each keeps
  // four draws of each of its four combinations (one pinned, three drawn), and each is half the work.
  // Each of the two laws took 16.0 to 17.0 s of CI's 60 s limit with the four pinned cases and 12 drawn, so it is 2 laws of the four pinned and 4 drawn each, with their own seeds.
  for (const parse of [false, true]) {
    for (const part of [1, 2]) {
      it(`a clean report passes, and a wrong ID or another blocking one fails, with${parse ? "" : "out"} a JSON.parse, part ${part} of 2`, () => {
        const seen = new Set<string>();
        fc.assert(
          fc.property(fc.record({ id: fc.boolean(), blocking: fc.boolean(), name: word }), ({ id, blocking, name }) => {
            const ran = lint({ [PROBE]: probe({ parse, id: id ? `fabrika/${name}` : null, blocking }) }, [
              "--warn=no-debugger",
            ]);

            const blocks = Number(parse) + Number(blocking) + Number(id);
            expect(ran.stdout).toContain(`oxlint: ${blocks} blocking, 0 advice`);
            expect(ran.stdout.includes(CODE)).toBe(parse);
            expect(ran.stdout.includes(ID)).toBe(id);
            expect(ran.status, ran.stdout + ran.stderr).toBe(blocks > 0 ? 1 : 0);
            seen.add(`${id}:${blocking}`);
          }),
          // The four combinations are drawn first, one each, so the coverage never rests on the seed; four more runs follow.
          {
            seed: 119120 + part,
            numRuns: 4,
            examples: [false, true].flatMap((id) =>
              [false, true].map(
                (blocking) => [{ id, blocking, name: "word" }] as [{ id: boolean; blocking: boolean; name: string }],
              ),
            ),
          },
        );
        expect(seen.size).toBe(4);
      });
    }
  }

  // Law 10 of docs/plan/effect-rules-small.md, and T930 L9. Only the real lint runner reads the
  // severity and the real config holds the rule's level, so two real runs stand where no generator can.
  it("scenario: the lint runner exits 1 on a wrong service ID, and 1 on a bare JSON.parse alone in a clean folder", () => {
    const wrong = lint({ [PROBE]: probe({ parse: false, id: "@kampus/libfabrika/Probe", blocking: false }) }, []);
    expect(wrong.stdout).toContain(ID);
    expect(wrong.stdout).toContain("oxlint: 1 blocking, 0 advice");
    expect(wrong.status, wrong.stdout + wrong.stderr).toBe(1);

    const parsed = lint({ [PROBE]: probe({ parse: true, id: null, blocking: false }) }, []);
    expect(parsed.stdout).toContain(CODE);
    expect(parsed.stdout).not.toContain(ID);
    expect(parsed.stdout).toContain("oxlint: 1 blocking, 0 advice");
    expect(parsed.status, parsed.stdout + parsed.stderr).toBe(1);
  });
});
