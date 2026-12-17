// Ticket 1926: reading and writing a Markdown file's frontmatter against a Schema. Laws F1 under S1 over the bodies, F3 and F4 here.
//
// The laws run in five files by law group, so each group runs in its own worker (ticket 2813): Frontmatter.test.ts holds F1 under S1
// over the data, F1 over the long fixed pieces, W1, F9 and F10; Frontmatter.split.test.ts F1 under S1 over the bodies, F3, F3 over the
// long fixed pieces, and F4; Frontmatter.shapes.test.ts F1 under S2 to S5; Frontmatter.form.test.ts F2 and F11, each also over the long
// fixed pieces, F12 and F2's anchor check; Frontmatter.refused.test.ts F5 and F6, each also over the long fixed pieces, F7, F8 and F13.
// Their shared helpers are in Frontmatter.checks.test-support.ts.
import { it } from "@effect/vitest";
import { deepStrictEqual, strictEqual } from "@effect/vitest/utils";
import { Effect, Option } from "effect";

import {
  BODY_ONLY,
  missing,
  pinnedRun,
  roundTrip,
  runs,
} from "./Frontmatter.checks.test-support.ts";
import * as Support from "./Frontmatter.test-support.ts";
import * as Frontmatter from "./Frontmatter.ts";

const bodiesS1 = (run: Support.Run) =>
  Effect.gen(function* () {
    const checked: Array<string> = [];

    for (const variant of Support.bodyVariants(run.seeds)) {
      checked.push(variant.group);

      yield* roundTrip(
        `body ${variant.group}`,
        Support.S1,
        Support.jsonData(run.json, variant.pools),
        variant.body,
      );
    }

    deepStrictEqual(missing(checked, BODY_ONLY), [], "groups never checked in this run");
  });

// ---------------------------------------------------------------------------------------------------------------------

// F1. Plants, each one wrong rule in Frontmatter.ts (run once, never kept):
//  read under yaml-1.1: `yes` reads back true, (h) red; write under failsafe: 87 comes back as text, S2 red;
//  rebuild the body from lines split on a lone \r too, (c) and (u) red; take the last fence, not the next, (t) red;
//  trim the body, (a) and (b) red; replace lone surrogates before writing, (f) red; key the map by key.toLowerCase(), (m) red.
it.effect.prop(
  "F1 write then read gives the same data and body, for every body of the file under S1",
  { run: Support.run },
  ({ run }) => bodiesS1(run),
  runs(300),
);

// F3's checks over one run's variants and bare files; `wide` takes the long fixed pieces of the pools too.
const oneSplit = (run: Support.Run, wide: boolean): void => {
  const checked: Array<string> = [];

  for (const variant of [
    ...Support.dataVariants(run.seeds, wide),
    ...Support.bodyVariants(run.seeds),
  ]) {
    const lines = Support.fenceFree(variant.pools.texts);

    for (const fence of ["---\n", "---\r\n"]) {
      const cut = Frontmatter.split(`${fence}${lines}${fence}${variant.body}`);

      deepStrictEqual(cut.frontmatter, Option.some(lines), `${variant.group}: frontmatter`);
      strictEqual(cut.body, variant.body, `${variant.group}: body`);
    }

    checked.push(variant.group);
  }

  for (const bare of Support.bareFiles(run.seeds)) {
    const cut = Frontmatter.split(bare.text);

    deepStrictEqual(
      cut.frontmatter,
      Option.none(),
      `${bare.group}: ${JSON.stringify(bare.text.slice(0, 40))}`,
    );
    strictEqual(cut.body, bare.text, `${bare.group}: the whole file is the body`);
    checked.push(bare.group);
  }

  deepStrictEqual(
    missing(checked, [...Support.TEXT_REQUIRED, ...Support.BARE_REQUIRED]),
    [],
    "groups never checked in this run",
  );
};

// F3. Plants: compare `line.trim()` with `---`, so (w)'s `--- ` is a fence, red; take the last fence, not the next, (t) red.
it.prop(
  "F3 the one split: the next fence closes the frontmatter, with LF or CRLF fences; no first fence means none",
  { run: Support.run },
  ({ run }) => oneSplit(run, false),
  runs(300),
);

// F3 on the wide variants. Plant (run once, never kept): `split` takes a line of exactly 5,000 characters as a fence: red here, and the
// property, whose pieces are 4,999 at most, stays green.
it.effect("pinned: F3 the one split over the long fixed pieces of every group", () =>
  Effect.map(pinnedRun, (run) => oneSplit(run, true)),
);

// F4. Plant: read an unclosed `---` as an empty frontmatter, (x) red.
it.effect.prop(
  "F4 no frontmatter: a file with no opening fence, or no closing one, fails with NoFrontmatter",
  { run: Support.run },
  ({ run }) =>
    Effect.gen(function* () {
      const checked: Array<string> = [];

      for (const bare of Support.bareFiles(run.seeds)) {
        for (const [name, schema] of [
          ["S1", Support.S1],
          ["S2", Support.S2],
        ] as const) {
          const error = yield* Effect.flip(Frontmatter.read(bare.text, schema));

          strictEqual(
            error._tag,
            "NoFrontmatter",
            `${name} ${bare.group}: ${JSON.stringify(bare.text.slice(0, 40))}`,
          );
        }

        checked.push(bare.group);
      }

      deepStrictEqual(
        missing(checked, Support.BARE_REQUIRED),
        [],
        "groups never checked in this run",
      );
    }),
  runs(200),
);
