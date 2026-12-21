import { expectTypeOf, it } from "@effect/vitest";
import * as Identity from "@kalfa/identity/program";
import { Journal, Program } from "@kalfa/program";
import { type Array as Arr, Effect, Schema, Stream } from "effect";

import type { Sender } from "./index.ts";

it("S5 type: only a step supplies the sender read", () => {
  expectTypeOf(Identity.sender).toEqualTypeOf<
    Effect.Effect<Arr.NonEmptyReadonlyArray<Sender>, Identity.NoSender, Program.Step>
  >();
  const Ask = Schema.TaggedStruct("ask", {});
  const program = Program.make("asks").pipe(
    Program.inputs(Ask, function* () {
      yield* Identity.sender.pipe(Effect.catchTag("NoSender", () => Effect.void));
    }),
  );
  const run = Stream.make(Ask.make({})).pipe(program(), Stream.runDrain);
  expectTypeOf<Effect.Services<typeof run>>().toEqualTypeOf<Journal>();

  const alone = Effect.gen(function* () {
    return yield* Identity.sender;
  });
  // @ts-expect-error the caller has no Program.Step outside inputs
  // @effect-diagnostics-next-line missingEffectContext:off -- the compiler error on this line is the law
  const outside = () => Effect.runPromise(alone);
  expectTypeOf(outside).toBeFunction();
});
