import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect } from "effect";

import { identifier } from "./Line.test-support.ts";
import { back, open, strip, type } from "./terminal.test-support.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 4, full: 16 }) } };

it.effect.prop(
  "E10 a narrow look-back keeps the whole way out on screen",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      for (const joined of [false, true]) {
        const t = yield* open(
          undefined,
          { label: "room", destination: name, size: { columns: 36, rows: 6 } },
          {},
          undefined,
          {
            membership: { joined, revision: 0 },
            saveHistory: () => Effect.die("unexpected save"),
          },
        );
        yield* t.send(type("draft"), back);
        const lines = strip(yield* t.until(joined ? "Joined for updates" : "Join for updates"));
        expect(lines.split("\r\n").filter((line) => line.includes("Esc Return"))).toHaveLength(1);
      }
    }).pipe(Effect.scoped),
  depth,
);
