// Ticket 3534, kalfa/config (today's tooling): BL1 to BL3 of the approved plan (.kalfa/quests/3534-PLAN.md), for the line
// of a list of tables, read through the package's root entry (index.ts). Written before the code. The generators and the
// oracle are in SettingGroup.blocks.test-support.ts.
//
// What the code does, as these laws hold it to:
// - A list of tables written as `[[name]]` blocks is placed at its first block's header; one written as an inline key is
//   placed at that key. So an origin, and the place of a refusal, name a line, never 0 and never none.
// - A joined list the type refuses as a whole is placed at the nearest file that holds it.
// - A value a rebase made, that the type refuses, is placed at the same line.
//
// The files are in memory (MemoryFiles.test-support.ts). The oracle is written from what a draw wrote into each file.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Schema } from "effect";

import {
  diskOf,
  Draw,
  EXPECTED,
  filesOf,
  group,
  hereOf,
  Long,
  longOf,
} from "./SettingGroup.blocks.test-support.ts";
import { failure, start, succeeded } from "./SettingGroup.nested.test-support.ts";
import { Origin } from "./Sources.ts";

const check = { arbitrary: { runs: runsFor({ fast: 25, full: 100 }), size: 100 } };

/** The place a fault is at, as data: the file a person reads and its line. */
const placeOf = (error: { readonly place?: unknown } | undefined) => {
  const place = error?.place;

  return Schema.is(Schema.Struct({ path: Schema.String, line: Schema.optionalKey(Schema.Int) }))(
    place,
  )
    ? { path: place.path, line: place.line }
    : undefined;
};

// BL1: a joined list's fault is placed at the nearest holder's first line.
// Plants, run once and never kept: keep `Sources.file`'s origin in read.ts: no line; take the last span under the path:
// the last block's line; fall back to the nearest table above, as `lineAt` does: `[k]`'s line; drop the exact match: the
// inline key has no line; count from the file's first span: the comment lines move it; place at the root file.
it.effect.prop(
  "BL1: a joined list of tables that repeats a name across files stops the start, placed at the nearest holder's first header or inline key",
  { draw: Draw },
  ({ draw }) =>
    Effect.gen(function* () {
      const placed = filesOf(draw);
      const nearest = placed.at(-1);
      const error = failure(yield* start(group, diskOf(placed), { here: hereOf(draw) }));

      expect(error?.reason).toBe("invalid");
      expect(error?.message).toContain(`k.items is not a valid value. ${EXPECTED}`);
      expect(placeOf(error)).toEqual({ path: nearest?.name, line: nearest?.lines.items });
    }),
  check,
);

// BL2: an origin names the line its value starts on.
// Plants: as BL1 for the first block, the nearest table above, and `Sources.file`'s origin: line 0.
it.effect.prop(
  "BL2: a start that succeeds gives a list of tables, joined or not, an origin at the nearest holder's first header or inline key",
  { draw: Draw },
  ({ draw }) =>
    Effect.gen(function* () {
      const placed = filesOf(draw, false);
      const nearest = placed.at(-1);
      const { origins } = succeeded(yield* start(group, diskOf(placed), { here: hereOf(draw) }));

      expect(origins["k.items"]).toEqual(
        Origin.cases.file.make({ file: nearest?.name ?? "", line: nearest?.lines.items ?? -1 }),
      );

      const holder = placed.findLast((file) => file.plain);

      expect(origins["k.plain"]).toEqual(
        holder === undefined
          ? Origin.cases.default.make({})
          : Origin.cases.file.make({ file: holder.name, line: holder.lines.plain }),
      );
    }),
  check,
);

// BL3: a rebased value the type refuses is placed at its block.
// Plant: `rechecked` places by `Sources.file`'s origin: no line.
it.effect.prop(
  "BL3: a relative list of tables in a nested file whose rebase makes a value the type refuses stops the start `invalid` at the file's first header",
  { draw: Long },
  ({ draw }) =>
    Effect.gen(function* () {
      const file = longOf(draw);
      const error = failure(
        yield* start(group, { [file.path]: file.text }, { here: hereOf(draw) }),
      );

      expect(error?.reason).toBe("invalid");
      expect(placeOf(error)).toEqual({ path: file.name, line: file.line });
    }),
  check,
);
