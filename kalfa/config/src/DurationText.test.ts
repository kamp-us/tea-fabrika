// Ticket 2712, kalfa/config (today's tooling), slice 1: D1 to D4 of the approved plan
// (.kalfa/quests/kalfa-config-2712-PLAN.md), for `Setting.DurationText`. Written before the code. D5, the type law, is
// in `DurationText.types.test.ts`.
//
// What the code does, as these laws hold it to (the plan's "The shape"):
// - `Setting.DurationText` is one pattern over text: a number above zero, white space and a unit from nanos to weeks.
//   Nanos take a whole number, a fraction has at most three places, and a number has a whole part of at most
//   15 digits. Every text it takes, Effect's `Schema.DurationFromString` reads as finite and above zero (D1).
// - It takes exactly the whole amounts and the fractions, and refuses the rest; each refused text Effect would read
//   above zero is a named narrowing (D2).
// - It has an exact JSON Schema form, which reads each value as the schema does (D3).
// - A start that refuses it says the rule in words, never the pattern (D4).
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { ConfigProvider, Effect, Layer, Schema } from "effect";

import {
  type Case,
  cases,
  DURATION_TEXT_CLASSES,
  type DurationTextClass,
  readsAboveZero,
} from "./DurationText.test-support.ts";
import { Setting, SettingGroup } from "./index.ts";
import * as JsonSchema from "./JsonSchema.ts";
import * as MemoryFiles from "./MemoryFiles.test-support.ts";
import { refusal } from "./SettingGroup.snapshot.test-support.ts";
import { editorAccepts, editorFor, Reach, TextDraw } from "./SettingGroup.text.test-support.ts";

const check = { arbitrary: { runs: runsFor({ fast: 50, full: 200 }), size: 100 } };

const label = (one: Case) => `${one.id}: ${JSON.stringify(one.value)}`;

// Plants: (z) write `WHOLE` as `\d{1,15}`: `0 seconds` passes, red; (n) let nanos take `\.\d{1,3}`: `0.4 nanos` passes,
// red; (r) widen `PART` to `0+\.\d+`: `0.0004 micros` passes, red; (o) drop the 15-digit bound: 310 digits of millis
// pass as Infinity, red; drop the `^` anchor: a near miss with text before it passes, red.
it.effect.prop(
  "D1 every accepted text is a length above zero: when Setting.DurationText takes a generated text, Schema.DurationFromString reads it as finite and above zero",
  { draw: TextDraw },
  ({ draw }) =>
    Effect.sync(() => {
      const reach = new Reach<DurationTextClass>(DURATION_TEXT_CLASSES);
      const holds = Schema.is(Setting.DurationText);

      for (const one of [
        ...cases(draw),
        { id: "e" as const, value: `x1 seconds`, taken: false, narrowing: false },
      ]) {
        if (holds(one.value)) {
          expect(readsAboveZero(one.value), label(one)).toBe(true);
        }

        reach.mark(one.id);
      }

      reach.done();
    }),
  check,
);

// Plants: drop `weeks?` from the units: `2 weeks` is refused, (u) red; drop the fraction-below-one branch: `0.5
// seconds` is refused, (d) red; write `\s` for `\s+`: three spaces are refused, (u) red; add `|Infinity`: (e) red.
it.effect.prop(
  "D2 the schema takes exactly its classes: whole amounts and fractions are taken, zero, fractions of a nano, fractions that round to zero, more places, too many digits, Effect's near misses and values that are no text are refused, and each refused text Effect reads above zero is a named narrowing",
  { draw: TextDraw },
  ({ draw }) =>
    Effect.sync(() => {
      const reach = new Reach<DurationTextClass>(DURATION_TEXT_CLASSES);
      const holds = Schema.is(Setting.DurationText);

      for (const one of cases(draw)) {
        expect(holds(one.value), label(one)).toBe(one.taken);
        expect(readsAboveZero(one.value), `${label(one)}: Effect reads it above zero`).toBe(
          one.taken || one.narrowing,
        );
        reach.mark(one.id);
      }

      reach.done();
    }),
  check,
);

// Plants: (m) write the check as a bare `Schema.makeFilter` over `DurationFromString`, as today: `make` throws, red;
// drop the `u` flag: Effect writes no pattern, `make` throws, red.
it.effect.prop(
  "D3 its JSON Schema form is exact: JsonSchema.make writes Setting.DurationText without throwing, and the editor read back takes a generated value exactly when the schema does",
  { draw: TextDraw },
  ({ draw }) =>
    Effect.sync(() => {
      const reach = new Reach<DurationTextClass>(DURATION_TEXT_CLASSES);
      const holds = Schema.is(Setting.DurationText);
      const written = () =>
        JsonSchema.format(JsonSchema.make(Schema.toCodecJson(Setting.DurationText)));

      expect(written).not.toThrow();

      const editor = editorFor(written());

      for (const one of cases(draw)) {
        expect(editorAccepts(editor, one.value), label(one)).toBe(holds(one.value));
        reach.mark(one.id);
      }

      reach.done();
    }),
  check,
);

const NAME = "demo.wait";

const REPO = "/work/.demo/demo.toml";

const groupOf = () =>
  SettingGroup.make(
    "demo",
    Setting.make(NAME, Setting.DurationText).pipe(
      Setting.withDefault("10 seconds"),
      Setting.withDescription("How long the demo waits."),
    ),
  );

const started = (text: string) =>
  Effect.exit(
    Effect.scoped(
      Layer.build(
        SettingGroup.layer(groupOf(), { version: "1.2.3", repo: "/work" }).pipe(
          Layer.provide(
            MemoryFiles.layer({ files: { [REPO]: `[demo]\nwait = ${JSON.stringify(text)}\n` } }),
          ),
        ),
      ),
    ).pipe(
      Effect.provide(
        ConfigProvider.layer(ConfigProvider.fromEnv({ env: { HOME: "/people/one" } })),
      ),
    ),
  );

/** One text of each refused class, not drawn: the message's form does not change with the text. */
const REFUSED: ReadonlyArray<readonly [DurationTextClass, string]> = [
  ["z", "0 seconds"],
  ["n", "1.5 nanos"],
  ["p", "0.0001 seconds"],
  ["o", `${"1".repeat(16)} seconds`],
  ["e", "Infinity"],
  ["e", "-5 seconds"],
];

// Plant: drop the `.annotate(...)` and the `message`: the message holds the pattern, red.
it.effect(
  "D4 scenario: a refusal names the rule in words: a group whose one setting is Setting.DurationText, given a refused text in its repo file, stops the start invalid, and its message names a length of time above zero and never the pattern",
  () =>
    Effect.gen(function* () {
      for (const [id, text] of REFUSED) {
        const refused = refusal(yield* started(text));

        expect(refused.reason, `${id}: ${text}`).toBe("invalid");
        expect(refused.line, `${id}: ${text}: its line`).toBe(2);
        expect(refused.message, `${id}: ${text}: the rule in words`).toContain(
          "a length of time above zero",
        );
        expect(refused.printed, `${id}: ${text}: never the pattern`).not.toMatch(
          /\[1-9\]|\\d|\(\?:/u,
        );
      }
    }),
);
