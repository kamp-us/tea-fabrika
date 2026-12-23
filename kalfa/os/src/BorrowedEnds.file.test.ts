// Every pair of ends of one line, against a small model of who hears whom. Plants: keep the lines of a script that is over; hand a script to a
// check without the ones behind it; or take any fault for a loop.
import { expect, it } from "@effect/vitest";
import { EntryId } from "@kalfa/ledger";
import { Effect } from "effect";

import { type Holder, holders, kinds, laws, scripts } from "./BorrowedEnds.test-support.ts";
import { programs } from "./BorrowedLines.test-support.ts";
import { lab } from "./Startup.test-support.ts";

laws("file");

// The jobs of the laws above are started as a start file does, and refused at their first turn. This one asks the start file itself.
it.effect(
  "C16 a start file refuses a script that leads from each end to each other one only for a loop that is there",
  () =>
    Effect.gen(function* () {
      const made = programs();
      const own = {
        scripts,
        roles: { provider: "provider", x: "provider", y: "provider" },
        programs: {
          "tickets/relay": made.says("relay", "pass", "passed"),
          "tickets/sync_log": made.steps.sync_log,
          "tickets/own_provider": { declaration: made.owned, implementation: made.ownedProvides },
          provider: { declaration: made.provider, implementation: made.provides },
        },
      };
      const f = yield* lab(16, 0, "", false, { own });
      const p = yield* f.open;
      const source = ["from /packs/fabrika use provider, one, two, borrows, pass"];
      const make = (kind: Holder, as: string): readonly string[] => {
        const behind = kind === "deep" ? "lent" : kind === "lent" ? "process" : undefined;
        const under = behind ? make(behind, as + "_b") : [];
        const program = behind ? "borrows" : kind === "process" ? "provider" : kind;
        const given = behind ? ` with { provider: @${as}_b }` : "";
        source.push(`summon ${program}${given} as ${as}`);
        return [as, ...under];
      };
      const wanted: Record<string, string> = {};
      const line = (x: string, y: string, loop: boolean) => {
        const as = `${x}_to_${y}`;
        source.push(`summon pass with { x: @${x}, y: @${y} } as ${as}`);
        wanted[as] = loop ? "refused" : "started";
      };
      const others = kinds.map((kind) => [kind, make(kind, "to_" + kind)[0]!] as const);
      for (const from of kinds) {
        const [first, ...under] = make(from, from);
        for (const [, other] of others) line(first!, other, false);
        // Itself, and all that it hears.
        for (const end of [first!, ...under]) line(first!, end, true);
      }
      const all = yield* p.deploy({
        request: EntryId.make("table"),
        source: source.join("\n"),
        deploy: "all",
      });
      const said = Object.fromEntries(
        all.flatMap(({ name, status }) =>
          name !== undefined && name in wanted ? [[name, status]] : [],
        ),
      );
      expect(said).toEqual(wanted);
      expect(Object.keys(wanted)).toHaveLength(kinds.length ** 2 + Object.keys(holders).length + 3);
    }).pipe(Effect.scoped),
  120_000,
);
