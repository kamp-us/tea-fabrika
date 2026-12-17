// Ticket 1927: setting values in a Markdown file's frontmatter and keeping every other byte. Laws E5 and E9 here.
//
// The laws run in five files by law group, so each group runs in its own worker (ticket 2813): Frontmatter.set.test.ts holds E1, E2 and E3
// for classes a to l, and E2 and E3 over the wide cases; Frontmatter.set.values.test.ts E2 and E3 for classes m to v, and E3 under S2, S3
// and S5; Frontmatter.set.body.test.ts E4, E7 and E8; Frontmatter.set.lines.test.ts E6; Frontmatter.set.written.test.ts E5 and E9. Their
// shared helpers are in Frontmatter.set.checks.test-support.ts.
//
// Each plant below is one wrong rule in Frontmatter.ts, run once by hand against a copy of the product and never kept.
import { expect, it } from "@effect/vitest";
import { deepStrictEqual, strictEqual } from "@effect/vitest/utils";
import { Effect, Predicate, Result } from "effect";

import { answerFrontmatter, labeled, runs, short } from "./Frontmatter.set.checks.test-support.ts";
import * as Support from "./Frontmatter.set.test-support.ts";
import * as Base from "./Frontmatter.test-support.ts";
import * as Frontmatter from "./Frontmatter.ts";

// E5. Plant: edit every key in `values`, changed or not, so `'x'` becomes `x`, (t) red.
it.effect.prop(
  "E5 no change gives the same text: values the file already holds give the input back byte for byte, under S1 and S3",
  { run: Base.run },
  ({ run }) =>
    Effect.gen(function* () {
      const same = Support.sameSets(run);
      const seen = new Set<string>();

      for (const c of same.s1) {
        const text = Support.fileText(c.typed, c.body);
        const answer = yield* labeled(c.name, Frontmatter.set(text, c.values, Base.S1));

        strictEqual(answer, text, `${c.name}: the text changed`);

        for (const form of c.forms) {
          seen.add(form);
        }
      }

      const s3 = yield* labeled(same.s3.name, same.s3.check);

      strictEqual(
        s3.answer,
        same.s3.text,
        "S3: the text of a number the Schema reads the same changed",
      );

      for (const form of same.s3.forms) {
        seen.add(form);
      }

      deepStrictEqual(Support.unreached(seen, ["t"]), [], "classes never checked in this run");
    }),
  runs(200),
);

const nonEmptyCollection = (value: Support.Json): boolean =>
  Array.isArray(value)
    ? value.length > 0
    : Predicate.isObject(value) && Object.keys(value).length > 0;

const leading = (line: string): number => line.length - line.trimStart().length;

// E9. Plants: leave yaml's flow padding on, so `[ a, b ]`, (r) red; indent only the first line of a new block map, (s) red.
it.effect.prop(
  "E9 how a new value is written: one line in flow style with no padding where the old value was on its key's line, block style where it was below",
  { run: Base.run },
  ({ run }) =>
    Effect.gen(function* () {
      const placed = Support.placedSets(run);
      const text = Support.fileText(placed.typed, placed.body);
      const answer = yield* labeled("placed", Frontmatter.set(text, placed.values, Base.S1));
      const changed = Support.changedKeys(placed.typed, placed.values);
      const kept = Support.keeps(placed.typed, answerFrontmatter(answer, "placed"), changed, false);

      if (Result.isFailure(kept)) {
        return expect.unreachable(`placed: ${kept.failure}`);
      }

      for (const written of kept.success) {
        const key = written.keys[0] ?? expect.unreachable("a key");
        const slot = Support.slotOfKey(placed.typed, key) ?? expect.unreachable(`no pair ${key}`);
        const value = placed.values[key] ?? null;
        const place = Support.placeFor(placed.typed, slot);
        const label = `${slot.form} set to ${short(value)}: ${short(written.text)}`;
        const one = written.text.replace(/\n$/u, "");

        strictEqual(
          written.text.endsWith("\n"),
          slot.value.endsWith("\n"),
          `${label}: the line break after the value`,
        );

        if (place.kind === "empty") {
          strictEqual(one, ` ${Support.flowText(value)}`, label);
        } else if (place.kind === "inline" || !nonEmptyCollection(value)) {
          const indent = place.kind === "below" && place.compact ? 2 : 0;

          strictEqual(one, `${" ".repeat(indent)}${Support.flowText(value)}`, label);
        } else {
          // Block style: the first line starts where the old value did, the others at the column or deeper.
          const column = place.compact && !Array.isArray(value) ? 2 : place.column;
          const lines = one.split("\n");

          strictEqual(
            leading(lines[0] ?? ""),
            Math.max(0, column - place.column),
            `${label}: first line`,
          );
          strictEqual(
            Array.isArray(value)
              ? (lines[0] ?? "").trimStart().startsWith("- ")
              : /^ *[a-z]+:/u.test(lines[0] ?? ""),
            true,
            `${label}: block style`,
          );

          for (const line of lines.slice(1)) {
            strictEqual(
              leading(line) >= column,
              true,
              `${label}: line ${JSON.stringify(line)} is left of column ${column}`,
            );
          }
        }
      }

      const seen = new Set(placed.forms);

      deepStrictEqual(Support.unreached(seen, ["r"]), [], "lists never checked in this run");
      deepStrictEqual(
        ["s:empty", "s:three deep"].filter((form) => !seen.has(form)),
        [],
        "maps never checked in this run",
      );
    }),
  runs(200),
);
