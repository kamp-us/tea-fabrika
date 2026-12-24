// Fills the case table from runs. What is asserted is what the report claims.
import { writeFileSync } from "node:fs";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { cases, forms, play } from "./cases.ts";

it.effect("N and V cases, as run", () =>
  Effect.gen(function* () {
    const rows: Record<string, Record<string, unknown>> = {};
    for (const [name, one] of Object.entries(cases))
      for (const form of forms) (rows[name] ??= {})[form] = yield* play(form, one);
    writeFileSync(new URL("./cases.json", import.meta.url), JSON.stringify(rows, null, 1) + "\n");
    /** The forms whose bad table the real bind accepts. Every other form is refused there. */
    const accepted: Record<string, ReadonlyArray<string>> = {
      "N1 missing": ["of", "names"],
      "N2 one too many": ["of", "names"],
      "N3 not a function": ["of", "names"],
      "N4 second path, bad": ["of", "names", "table"],
      "N5 spread and computed, bad": ["of", "names"],
      "N6 another declaration": ["of", "names"],
      "N7 undeclared service": [...forms],
      "N9 checked and loaded differ": ["of"],
    };
    for (const [name, row] of Object.entries(rows))
      expect(
        Object.keys(row).filter((form) => (row[form] as any).bind === "accepted"),
        name,
      ).toEqual(accepted[name] ?? [...forms]);
    // No form calls setup, a handler or a service while a program is inspected and bound.
    for (const row of Object.values(rows))
      for (const made of Object.values(row)) expect((made as any).before.slice(0, 5)).toBe("0/0/0");
  }),
);
