// A2 and the shape of `approve`: a line can only start it, it asks its host once, and it ends on every answer. Its rows are in `words.test.ts`.
import { expect, it } from "@effect/vitest";
import { Journal, Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Schema, Stream } from "effect";

import * as approve from "./approve.fab.ts";
import pack from "./package.json" with { type: "json" };

const Args = Schema.Struct(approve.declaration.args);

// Plant: an input `yes`.
it.effect("A2 `approve` takes nothing but its start, and has one service to call", () =>
  Effect.gen(function* () {
    const told = yield* Effect.fromResult(Program.inspect(approve.declaration));
    expect(told.name).toBe("approve");
    expect(Object.keys(told.inputs)).toEqual(["@wake"]);
    expect(told.inputs["@wake"]?.actions).toEqual(["approve"]);
    expect(told.needs.map(({ operation }) => operation)).toEqual(["approve"]);
    expect(pack.exports["./approve"]).toBe("./approve.fab.ts");
  }),
);

/** What a person may give, and what is no commit or no bare `--yes`. */
const taken = [
  [{ commit: "3f9a2c1" }, true],
  [{ commit: "3f9a2c1".padEnd(39, "0") }, true],
  [{ commit: "3f9a2c1".padEnd(40, "0") }, true],
  [{ commit: "3f9a2c1".padEnd(40, "0"), yes: true }, true],
  // The program refuses it with its own words, so the line itself is fine.
  [{ commit: "3f9a2c1", yes: true }, true],
  [{ commit: "3f9a2c" }, false],
  [{ commit: "3f9a2c1".padEnd(41, "0") }, false],
  [{ commit: "3F9A2C1" }, false],
  [{ commit: "main" }, false],
  [{ commit: "3f9a2c1", yes: false }, false],
  [{ commit: "3f9a2c1", yes: "yes" }, false],
  [{ yes: true }, false],
] as const;
it("A4 a line names a commit by 7 to 40 characters, and `--yes` is there or it is not", () => {
  for (const [args, fits] of taken) expect(Schema.is(Args)(args), JSON.stringify(args)).toBe(fits);
});

// Plants: leave the ending out after one of the answers; ask twice.
it.effect.prop(
  "A2 every answer ends it: the host is asked once, with what was typed, and a second start does nothing",
  {
    args: Arbitrary.schema(Args),
    answer: Arbitrary.schema(approve.approve.answer),
    id: Program.DeliveryId,
  },
  ({ args, answer, id }) =>
    Effect.gen(function* () {
      const program = yield* Effect.fromResult(
        Program.bind({ declaration: approve.declaration, implementation: approve.implementation }),
      );
      const asked: unknown[] = [];
      const host = approve.Approvals.of({
        contract: approve.approve,
        call: (input) =>
          Effect.sync(() => {
            asked.push(input);
            return answer;
          }),
      });
      const wake = { _tag: "@wake", data: {} } as const;
      const outputs = yield* Stream.make(
        Program.deliver(wake, { id }),
        Program.deliver(wake, { id: Program.DeliveryId.make(id + "-again") }),
      ).pipe(
        // SAFETY: the program's own type says that a flag is always there. Its schema, which is what reads the args, lets it be left out.
        program(args as typeof args & { readonly yes: true }),
        Stream.runCollect,
        Effect.provideService(approve.Approvals, host),
        Effect.provide(Journal.layerMemory),
      );
      expect(asked).toEqual([{ args, id }]);
      expect(outputs.at(-1)).toEqual({ answer });
    }),
  { arbitrary: { runs: runsFor({ fast: 30, full: 300 }) } },
);
