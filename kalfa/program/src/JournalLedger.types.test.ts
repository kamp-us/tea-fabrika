// L13 and L14's type line: what the journal on the ledger asks for and gives, and that the swap leaves a program's types as they were. They are
// checked by the compiler (`tsc`, and the root `typecheck`), and the file also runs under vitest by path; each line that must not compile sits in a
// thunk the helper never calls, with its `@ts-expect-error` above it, so a refusal that stops being a compile error fails `tsc` as an unused
// directive.
import { expectTypeOf, it } from "@effect/vitest";
import type { Ledger, RemoteLedger } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Effect, Layer } from "effect";

import { Journal } from "./index.ts";
import { onLedger, onMemory } from "./JournalLedger.test-support.ts";
import * as JournalLedger from "./JournalLedger.ts";

// L13. Plant: ask for `Ledger`, and the requirement line is red and the refusal compiles.
const asks = () => {
  const layer = JournalLedger.layer();

  expectTypeOf<Layer.Services<typeof layer>>().toEqualTypeOf<RemoteLedger>();
  expectTypeOf<Layer.Success<typeof layer>>().toEqualTypeOf<Journal>();
  expectTypeOf<Layer.Error<typeof layer>>().toEqualTypeOf<never>();

  const full = layer.pipe(Layer.provide(MemoryLedger.layer()));

  expectTypeOf<Layer.Services<typeof full>>().toEqualTypeOf<never>();

  const settled: Layer.Layer<Journal> = full;

  return () => {
    // @ts-expect-error -- the layer does not give the full Ledger, only the journal
    const wrong: Layer.Layer<Ledger> = full;

    return [settled, wrong];
  };
};

// L14's type line. Plant: make `layer` give a service of its own in place of `Journal`, and this line is red.
const swaps = () => {
  expectTypeOf(onLedger).toEqualTypeOf(onMemory);
  expectTypeOf<Effect.Services<ReturnType<typeof onLedger>>>().toEqualTypeOf<
    Effect.Services<ReturnType<typeof onMemory>>
  >();
};

it("L13 type: the journal on the ledger asks for the RemoteLedger alone and gives the Journal; a full Ledger layer leaves nothing asked", () => {
  // type: what the compiler takes is the law; the helpers run so they are not dead code.
  asks();
});

it("L14 type: the swap leaves the hacker's run with the same type", () => {
  // type: what the compiler takes is the law.
  swaps();
});
