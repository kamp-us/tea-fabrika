import { expectTypeOf, it } from "@effect/vitest";
import type { Host, Local, makeApart, Sessions } from "@kalfa/agents/mac";
import type { makeTurns } from "@kalfa/agents/program";
import type { Program } from "@kalfa/program";
import type { Effect } from "effect";

// Plants: make the option one that has to be given; give it to `Mac.make` or to the Program API too.
it("type: O9 the trial is one field that may be left out, on what a process of its own is given, and nowhere else", () => {
  expectTypeOf<Exclude<keyof Local, keyof Sessions>>().toEqualTypeOf<"oneOpen">();
  expectTypeOf<Omit<Local, "oneOpen">>().toExtend<Parameters<typeof makeApart>[2]>();
  expectTypeOf<NonNullable<Local["oneOpen"]>>().toEqualTypeOf<{
    readonly name: string;
    readonly waits: (who: string, holder: string) => Effect.Effect<void>;
  }>();
  type Anywhere = keyof Parameters<typeof makeTurns>[1] | keyof Host<Program.Declaration, unknown>;
  expectTypeOf<Extract<Anywhere, "oneOpen" | "place">>().toEqualTypeOf<never>();
  expectTypeOf<Parameters<typeof makeTurns>["length"]>().toEqualTypeOf<2>();
});
