// Ticket 1926: reading and writing a Markdown file's frontmatter against a Schema. Laws F1, W1, F9 and F10 here.
//
// The laws run in five files by law group, so each group runs in its own worker (ticket 2813): Frontmatter.test.ts holds F1 under S1
// over the data, F1 over the long fixed pieces, W1, F9 and F10; Frontmatter.split.test.ts F1 under S1 over the bodies, F3, F3 over the
// long fixed pieces, and F4; Frontmatter.shapes.test.ts F1 under S2 to S5; Frontmatter.form.test.ts F2 and F11, each also over the long
// fixed pieces, F12 and F2's anchor check; Frontmatter.refused.test.ts F5 and F6, each also over the long fixed pieces, F7, F8 and F13.
// Their shared helpers are in Frontmatter.checks.test-support.ts.
import { it } from "@effect/vitest";
import { deepStrictEqual, strictEqual } from "@effect/vitest/utils";
import { Effect, Result, Schema } from "effect";

import {
  BODY_ONLY,
  GROUPS,
  inShape,
  missing,
  pinnedRun,
  roundTrip,
  runs,
  SHAPES,
  tagOrReason,
} from "./Frontmatter.checks.test-support.ts";
import * as Support from "./Frontmatter.test-support.ts";
import * as Frontmatter from "./Frontmatter.ts";

const dataS1 = (run: Support.Run, wide: boolean) =>
  Effect.gen(function* () {
    const checked: Array<string> = [];

    for (const variant of Support.dataVariants(run.seeds, wide)) {
      strictEqual(Support.reachedBy(variant), true, `group ${variant.group} is not in its pool`);

      const json = Support.jsonData(run.json, variant.pools);

      checked.push(variant.group, ...Support.jsonReached(json));

      yield* roundTrip(`S1 ${variant.group}`, Support.S1, json, variant.body);
    }

    deepStrictEqual(
      missing(
        checked,
        GROUPS.filter((id) => !BODY_ONLY.includes(id)),
      ),
      [],
      "groups never checked in this run",
    );
  });

// ---------------------------------------------------------------------------------------------------------------------

// F1. Plants, each one wrong rule in Frontmatter.ts (run once, never kept):
//  read under yaml-1.1: `yes` reads back true, (h) red; write under failsafe: 87 comes back as text, S2 red;
//  rebuild the body from lines split on a lone \r too, (c) and (u) red; take the last fence, not the next, (t) red;
//  trim the body, (a) and (b) red; replace lone surrogates before writing, (f) red; key the map by key.toLowerCase(), (m) red.
it.effect.prop(
  "F1 write then read gives the same data and body, for every group of input under S1",
  { run: Support.run },
  ({ run }) => dataS1(run, false),
  runs(300),
);

// F1 on the wide variants: the same checks over the long fixed pieces of the pools (up to 5,000 characters). Plant (run once, restored): `write` drops
// the data when a text is exactly 5,000 characters: the fixed piece goes red here, and the property, whose pieces are 4,999 at most, does not.
it.effect("pinned: F1 write then read over the long fixed pieces of every group", () =>
  Effect.gen(function* () {
    const wide = yield* pinnedRun;

    yield* dataS1(wide, true);

    for (const shape of SHAPES) {
      yield* inShape(shape, wide, true);
    }
  }),
);

// What `from` holds beyond `taken`, each piece counted as often as it comes: a drawn piece may equal a fixed one.
const beyond = (
  from: ReadonlyArray<string>,
  taken: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const left = [...taken];

  return from.filter((piece) => {
    const found = left.indexOf(piece);

    if (found < 0) {
      return true;
    }

    left.splice(found, 1);

    return false;
  });
};

// The wide-only fixed pieces of each group: (j)'s two texts of 5,000 characters and (l)'s three long keys.
const WIDE_ONLY: Readonly<Record<string, number>> = { j: 2, l: 3 };

// W1. Plants, each one wrong line in Frontmatter.test-support.ts (run once, never kept): either `wide` default back at `true`, red;
// SHORT at 5,000, so (j) adds none, red; SHORT at 199, so (j) adds four, red; dataVariants takes each group's pool as `true`, red.
it.effect(
  "pinned: W1 a pool that is not wide leaves out the fixed pieces over 200 characters, and only those",
  () =>
    Effect.gen(function* () {
      const { seeds } = yield* pinnedRun;

      deepStrictEqual(
        Support.dataVariants(seeds),
        Support.dataVariants(seeds, false),
        "dataVariants with no `wide`",
      );

      // A variant that is not wide holds its group's narrow pool: as texts and keys in a text group, as keys in a key group.
      for (const variant of Support.dataVariants(seeds)) {
        const text = Support.TEXT_GROUPS.find((g) => g.id === variant.group);
        const key = Support.KEY_GROUPS.find((g) => g.id === variant.group);

        if (text !== undefined) {
          deepStrictEqual(
            variant.pools.texts,
            text.pool(seeds),
            `variant ${variant.group}: its texts`,
          );
          deepStrictEqual(
            variant.pools.keys,
            text.pool(seeds),
            `variant ${variant.group}: its keys`,
          );
        }

        if (key !== undefined) {
          deepStrictEqual(
            variant.pools.keys,
            key.pool(seeds),
            `variant ${variant.group}: its keys`,
          );
        }
      }

      for (const g of [...Support.TEXT_GROUPS, ...Support.KEY_GROUPS]) {
        const narrow = g.pool(seeds);
        const wide = g.pool(seeds, true);
        const added = beyond(wide, narrow);

        deepStrictEqual(narrow, g.pool(seeds, false), `group ${g.id}: a pool with no \`wide\``);
        deepStrictEqual(
          beyond(narrow, wide),
          [],
          `group ${g.id}: the narrow pool holds a piece the wide one has not`,
        );
        strictEqual(
          added.length,
          WIDE_ONLY[g.id] ?? 0,
          `group ${g.id}: the pieces only the wide pool holds`,
        );

        for (const piece of added) {
          strictEqual(
            piece.length > 200,
            true,
            `group ${g.id}: a wide-only piece of ${piece.length} characters`,
          );
        }
      }
    }),
);

// F9. Plant: read under failsafe, so `0146` reads as text and the first line passes, red.
it.effect(
  "pinned: F9 the readings this change states, YAML 1.2's core schema in the installed yaml 2.9.1",
  () =>
    Effect.gen(function* () {
      const file = (...lines: ReadonlyArray<string>) => `---\n${lines.join("\n")}\n---\n`;
      const asText = yield* Effect.flip(
        Frontmatter.read(file("id: 0146"), Schema.Struct({ id: Schema.String })),
      );

      strictEqual(tagOrReason(asText), "schema", "id: 0146 is not text");

      const asNumber = yield* Frontmatter.read(
        file("id: 0146"),
        Schema.Struct({ id: Schema.Finite }),
      );

      deepStrictEqual(asNumber.data, { id: 146 });

      const words = yield* Frontmatter.read(
        file("a: yes", "b: on", "c: 2026-11-22", "d: ~"),
        Support.S1,
      );

      deepStrictEqual(words.data, { a: "yes", b: "on", c: "2026-11-22", d: null });

      const nan = yield* Effect.flip(Frontmatter.read(file("a: .nan"), Support.S1));

      strictEqual(tagOrReason(nan), "value", ".nan is not data");

      strictEqual(
        Result.getOrThrow(
          Frontmatter.write(
            { data: { id: "0146" }, body: "" },
            Schema.Struct({ id: Schema.String }),
          ),
        ),
        file('id: "0146"'),
        "the text 0146 is written quoted",
      );
    }),
);

// F10. Plant: read under failsafe, so `number: 87` is text and the good file fails, red.
it.effect(
  "scenario: F10 a decision-shaped file against a Schema made from a JSON Schema file",
  () =>
    Effect.gen(function* () {
      const body = "# A title\n\nText.\n";
      const good = `---\nnumber: 87\nstatus: accepted\ndecided: 2026-11-22\nsupersedes: [12, 40]\ndraft: false\nnote: ~\n---\n${body}`;
      const file = yield* Frontmatter.read(good, Support.S5);

      deepStrictEqual(file.data, {
        number: 87,
        status: "accepted",
        decided: "2026-11-22",
        supersedes: [12, 40],
        draft: false,
        note: null,
      });
      strictEqual(file.body, body);

      const again = yield* Frontmatter.read(
        Result.getOrThrow(Frontmatter.write(file, Support.S5)),
        Support.S5,
      );

      deepStrictEqual(again, file, "writing what was read and reading it again gives it back");

      for (const [name, bad] of [
        ["number as text", good.replace("number: 87", "number: '87'")],
        ["draft: yes", good.replace("draft: false", "draft: yes")],
      ] as const) {
        const error = yield* Effect.flip(Frontmatter.read(bad, Support.S5));

        strictEqual(tagOrReason(error), "schema", name);
      }
    }),
);
