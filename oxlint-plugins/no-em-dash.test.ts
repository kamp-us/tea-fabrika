// Decision 0097's banned characters rule for the em dash, in code (oxlint, through plant.ts) and in every other
// tracked text file (tracked-text.ts on a planted git tree). The generators are the plan's
// (.kalfa/quests/no-leakgrep-PLAN.md): (h) the em dash at each place of the place list, (i) the look-alikes that pass
// (U+2013, a hyphen, `--`, and the escapes a pattern spells it with), and (f) an allowed folder. The character is built
// from its code point here, so this file holds none.
import { afterAll, describe, expect, it } from "@effect/vitest";
import { Array as Arr, Record as Rec, Result } from "effect";
import * as fc from "fast-check";
import { plant } from "./plant.ts";
import { PLACES, placed, trees } from "./tracked-text.test-support.ts";
import { trackedText } from "./tracked-text.ts";

const CODE = "fabrika(no-em-dash)";

const RULE = "fabrika/no-em-dash";

const DASH = String.fromCodePoint(0x2014);

const made = trees();

afterAll(made.remove);

/** The look-alikes (i): an en dash, a hyphen, two hyphens, and the two escapes of the character, written as text. */
const LOOK_ALIKES = [String.fromCodePoint(0x2013), "-", "--", "\\u2014", "\\u{2014}"] as const;

// Source text has no domain Schema: a place's text is words with dashes and look-alikes between them.
const word = fc.stringMatching(/^[a-z]{1,5}$/);

const piece = fc.oneof(fc.constant(DASH), fc.constantFrom(...LOOK_ALIKES));

/** One place's text: a word, then pieces each followed by a word, so a line can hold several dashes. */
const text = fc.tuple(word, fc.array(fc.tuple(piece, word), { minLength: 1, maxLength: 4 })).map(
  ([first, rest]) =>
    `${first}${Arr.join(
      Arr.map(rest, ([p, w]) => `${p}${w}`),
      "",
    )}`,
);

/** Where each em dash starts in a place's text. */
const dashes = (written: string): ReadonlyArray<number> =>
  Arr.filter(
    Arr.map([...written.matchAll(new RegExp(DASH, "g"))], (m) => m.index),
    (at) => at >= 0,
  );

/** The rule's fires in each planted file, oxlint's for code and tracked-text.ts's for the rest, as `line:column`. */
const fired = async (files: Readonly<Record<string, string>>) => {
  const code = Rec.filter(files, (_, file) => /\.tsx?$/.test(file));
  const other = Rec.filter(files, (_, file) => !/\.tsx?$/.test(file));
  const linted = await plant(code, (f) => `${f.line}:${f.column}`);
  const pass = Result.getOrThrow(trackedText(made.tree({ files: other }), Rec.keys(other)));

  return Rec.map(files, (_, file) =>
    /\.tsx?$/.test(file)
      ? linted(CODE, file)
      : Arr.map(
          Arr.filter(pass.hits, (h) => h.file === file && h.rule === RULE),
          (h) => `${h.line}:${h.column}`,
        ),
  );
};

/** The cases E1 draws, each one holding every place. The mutation box caps a property's count to `MUTATE_RUNS`, so the tally is read only after all of these. */
const E1_RUNS = 12;

describe("E1: each em dash fires at its line and column in every place, and the look-alikes pass", () => {
  // Each run writes drawn text at every place of (d), so 12 runs hold 240 places, past the plan's 100, in 12 oxlint
  // starts. Plants, each run once in a scratch copy: also match U+2013, (i) red; read string values, so an escape
  // fires, (i) red; one report per file, (h) red.
  it("property: drawn text at every place fires once per em dash, at its line and its byte column", async () => {
    const reached = new Set<string>();
    let drawn = 0;

    await fc.assert(
      fc.asyncProperty(fc.array(text, { minLength: PLACES.length, maxLength: PLACES.length }), async (texts) => {
        drawn += 1;

        for (const each of [DASH, ...LOOK_ALIKES]) {
          if (Arr.some(texts, (t) => t.includes(each) && (each !== "-" || t.replaceAll("--", "").includes("-")))) {
            reached.add(each);
          }
        }

        const { files, fires } = placed(texts, (t) => t, dashes);

        expect(await fired(files)).toEqual(fires);
      }),
      { seed: 270192, numRuns: E1_RUNS },
    );

    // A capped run draws too few cases to reach every look-alike, so only a full run reads the tally; both numbers are asserted.
    const cap = Number(process.env.MUTATE_RUNS) || E1_RUNS;

    expect(drawn, "E1 drew its cases").toBe(Math.min(E1_RUNS, cap));
    expect(drawn >= E1_RUNS, "E1's reach is read at full depth only").toBe(cap >= E1_RUNS);

    if (drawn >= E1_RUNS) {
      expect([...reached].toSorted()).toEqual([DASH, ...LOOK_ALIKES].toSorted());
    }
  }, 120_000);
});

describe("E2: the em dash allow list is silent for em dashes and still read for home paths", () => {
  // scenario: one patch file holding both, under the config's `patches/**` entry, read by tracked-text.ts with the
  // repo's own config. Plants, each run once: drop the patches entry from the em dash list, (f) red; skip an allowed
  // folder for both rules, (a) red.
  it("scenario: a patch's em dash passes and its home path fires", () => {
    const patch = "patches/upstream@1.0.0.patch";

    const root = made.tree({
      files: { [patch]: `--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old ${DASH} text\n+cd ${"/home/"}a/work\n` },
    });

    const pass = Result.getOrThrow(trackedText(root, [patch]));

    expect(Arr.map(pass.hits, (h) => `${h.rule} ${h.file}:${h.line}:${h.column}`)).toEqual([
      `fabrika/no-home-path ${patch}:5:5`,
    ]);
  });
});
