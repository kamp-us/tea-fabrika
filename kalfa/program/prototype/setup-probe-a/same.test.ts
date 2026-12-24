// The type each form gives a bound program, against today's.
import { expectTypeOf, it } from "@effect/vitest";
import { Program } from "@kalfa/program";

import * as each from "./author/each.ts";
import * as given from "./author/given.ts";
import * as names from "./author/names.ts";
import * as of from "./author/of.ts";
import { ci, cr, rt } from "./author/shared.ts";
import * as table from "./author/table.ts";
import * as today from "./author/today.ts";
import * as yielded from "./author/yield.ts";

const bindCi = (i: typeof today.ci) =>
  Program.bind({ declaration: ci.declaration, implementation: i });
const bindRt = (i: typeof today.read_ticket) =>
  Program.bind({ declaration: rt.declaration, implementation: i });
const bindCr = (i: typeof today.changerequest) =>
  Program.bind({ declaration: cr.declaration, implementation: i });

it("V1 type: a bound program has the type it has today, in every form", () => {
  const negative = () => {
    const c = { declaration: ci.declaration };
    expectTypeOf(Program.bind({ ...c, implementation: of.ci })).toEqualTypeOf<
      ReturnType<typeof bindCi>
    >();
    expectTypeOf(Program.bind({ ...c, implementation: names.ci })).toEqualTypeOf<
      ReturnType<typeof bindCi>
    >();
    expectTypeOf(Program.bind({ ...c, implementation: table.ci })).toEqualTypeOf<
      ReturnType<typeof bindCi>
    >();
    expectTypeOf(Program.bind({ ...c, implementation: given.ci })).toEqualTypeOf<
      ReturnType<typeof bindCi>
    >();
    expectTypeOf(Program.bind({ ...c, implementation: each.ci })).toEqualTypeOf<
      ReturnType<typeof bindCi>
    >();
    expectTypeOf(Program.bind({ ...c, implementation: yielded.ci })).toEqualTypeOf<
      ReturnType<typeof bindCi>
    >();
    const r = { declaration: rt.declaration };
    expectTypeOf(Program.bind({ ...r, implementation: of.read_ticket })).toEqualTypeOf<
      ReturnType<typeof bindRt>
    >();
    expectTypeOf(Program.bind({ ...r, implementation: names.read_ticket })).toEqualTypeOf<
      ReturnType<typeof bindRt>
    >();
    expectTypeOf(Program.bind({ ...r, implementation: table.read_ticket })).toEqualTypeOf<
      ReturnType<typeof bindRt>
    >();
    expectTypeOf(Program.bind({ ...r, implementation: given.read_ticket })).toEqualTypeOf<
      ReturnType<typeof bindRt>
    >();
    expectTypeOf(Program.bind({ ...r, implementation: each.read_ticket })).toEqualTypeOf<
      ReturnType<typeof bindRt>
    >();
    expectTypeOf(Program.bind({ ...r, implementation: yielded.read_ticket })).toEqualTypeOf<
      ReturnType<typeof bindRt>
    >();
    const w = { declaration: cr.declaration };
    expectTypeOf(Program.bind({ ...w, implementation: of.changerequest })).toEqualTypeOf<
      ReturnType<typeof bindCr>
    >();
    expectTypeOf(Program.bind({ ...w, implementation: names.changerequest })).toEqualTypeOf<
      ReturnType<typeof bindCr>
    >();
    expectTypeOf(Program.bind({ ...w, implementation: table.changerequest })).toEqualTypeOf<
      ReturnType<typeof bindCr>
    >();
    expectTypeOf(Program.bind({ ...w, implementation: given.changerequest })).toEqualTypeOf<
      ReturnType<typeof bindCr>
    >();
    expectTypeOf(Program.bind({ ...w, implementation: each.changerequest })).toEqualTypeOf<
      ReturnType<typeof bindCr>
    >();
    expectTypeOf(Program.bind({ ...w, implementation: yielded.changerequest })).toEqualTypeOf<
      ReturnType<typeof bindCr>
    >();
    // The check itself can fail.
    const other = Program.bind({ ...w, implementation: of.changerequest });
    expectTypeOf(other).not.toEqualTypeOf<ReturnType<typeof bindCi>>();
  };
  expectTypeOf(negative).toEqualTypeOf<() => void>();
});
