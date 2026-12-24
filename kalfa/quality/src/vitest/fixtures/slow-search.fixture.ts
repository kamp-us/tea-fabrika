// K1's fixture (FirstFailure.integration.test.ts): one law in the engine `K1_ENGINE` names. Its first failing draw
// throws. The next one, in the search for a smaller case, holds the worker in a loop that nothing can interrupt, then
// says so on stderr, which Vitest does not collect. It checks nothing itself.
import { it } from "@effect/vitest";
import { Schema } from "effect";
import fc from "fast-check";

let failures = 0;

const planted = (n: number): void => {
  if (n <= 20) return;
  failures++;
  if (failures === 1) throw new Error("the original fault");
  if (failures > 2) return;
  const end = performance.now() + 5_000;
  while (performance.now() < end);
  process.stderr.write("the stall is over\n");
};

if (process.env.K1_ENGINE === "effect") {
  it.prop(
    "a law with a slow search",
    { n: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000 })) },
    ({ n }) => planted(n),
  );
} else {
  it("a law with a slow search", () => fc.assert(fc.property(fc.nat(1_000), planted)));
}
