// Small draws shared by the model and check generators.
import { Arbitrary, Array as Arr, Schema } from "effect";

/** The shared seed: a fixed seed makes a red run repeat. */
export const SEED = 209201;

// ---- the small tools the generators are built from

/** A whole number from `minimum` to `maximum`. */
export const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** One of the choices. */
export const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((index) => Arr.getUnsafe(choices, index)));

export const LOWER = [..."abcdefghijklmnopqrstuvwxyz"];

export const INSIDE = [...LOWER, ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"];

/** A word: a lowercase letter, then up to six letters and digits, and no `_`. The model's own name and the texts a bad name is made from are words. */
export const word: Arbitrary.Arbitrary<string> = Arbitrary.all({
  head: pick(LOWER),
  rest: Arbitrary.array(pick(INSIDE), { maxLength: 6 }),
}).pipe(Arbitrary.map(({ head, rest }) => `${head}${rest.join("")}`));

export const at = <A>(items: ReadonlyArray<A>, index: number): A =>
  Arr.getUnsafe(items, index % items.length);
