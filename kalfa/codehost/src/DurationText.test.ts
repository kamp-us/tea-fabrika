// C2 (ticket 2723): `@kalfa/git` keeps its own copy of duration text, since it imports no kalfa package, and this law holds that copy equal to
// `@kalfa/config`'s `Setting.DurationText`. It lives here because codehost is the one package that imports both. It reads git's four time fields
// through the exported `Limits.fields`, so a field swapped to another schema shows on its own. It runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Setting } from "@kalfa/config";
import * as JsonSchema from "@kalfa/config/JsonSchema";
import * as GitSettings from "@kalfa/git/Settings";
import { Effect, Schema } from "effect";

import { SEED } from "./CodeHost.test-support.ts";
import { CLASSES, cases, Draw, type DurationTextClass } from "./DurationText.test-support.ts";

const { time, remote, kill, stale } = GitSettings.Limits.fields;

const FIELDS = { time, remote, kill, stale } as const;

// Plants: (m) keep today's `isDurationText` `makeFilter`: `make` throws, and `1.5 nanos` and `0.0001 seconds` are taken by git only; (o) write
// `WHOLE` as `0*[1-9]\d{0,15}`: 16 digits are taken by git only; (n) let the nanos branch take `(?:\.\d{1,3})?`; (d) drop the `PART` branch; (r) widen
// `PART` to `0+\.\d+`; (u) write `\s` for `\s+`; drop the `u` flag: `make` throws; (f) put `stale` back on the old rule alone: red for `stale` only;
// reword the `title`: the documents differ.
it.effect.prop(
  "C2 git's duration text is config's: each of git's time, remote, kill and stale writes a JSON Schema document equal to Setting.DurationText's, and takes a generated text of every class exactly when Setting.DurationText does, which gives the class's own verdict",
  { draw: Draw },
  ({ draw }) =>
    Effect.sync(() => {
      const config = Schema.is(Setting.DurationText);
      const document = JsonSchema.make(Setting.DurationText);
      const reached = new Set<DurationTextClass>();

      for (const one of cases(draw)) {
        expect(config(one.value), `config: ${one.id}: ${JSON.stringify(one.value)}`).toBe(
          one.taken,
        );
        reached.add(one.id);
      }

      expect([...reached].toSorted(), "every class is reached").toEqual([...CLASSES].toSorted());

      for (const [name, field] of Object.entries(FIELDS)) {
        expect(() => JsonSchema.make(field), `${name}: written as JSON Schema`).not.toThrow();
        expect(JsonSchema.make(field), `${name}: the same document`).toEqual(document);

        const git = Schema.is(field);

        for (const one of cases(draw)) {
          expect(git(one.value), `${name}: ${one.id}: ${JSON.stringify(one.value)}`).toBe(
            config(one.value),
          );
        }
      }
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);
