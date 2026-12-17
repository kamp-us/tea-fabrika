// The helpers that two or more of Frontmatter's law files read (ticket 1926), moved out of them when the laws were split by law group (ticket 2813).
//
// Every property law takes one `run` (see Frontmatter.test-support.ts) and checks it once per group of input, so each group is reached in
// every run. A law keeps the group ids it checked and fails when `REQUIRED` is not all there.
import { expect } from "@effect/vitest";
import { deepStrictEqual, strictEqual } from "@effect/vitest/utils";
import { Arbitrary, Effect, Predicate, Result, Schema } from "effect";

import * as Support from "./Frontmatter.test-support.ts";
import * as Frontmatter from "./Frontmatter.ts";

export const runs = (count: number) => ({ arbitrary: { runs: count } });

/** The one run the pinned laws over the long fixed pieces take: F1's run, seed 119120. */
export const pinnedRun = Effect.map(
  Arbitrary.sampleEffect(Support.run, { count: 1, seed: 119120 }),
  ([run]) => run ?? expect.unreachable("no run"),
);

export const GROUPS = Support.REQUIRED;

export type Failure = Frontmatter.NoFrontmatter | Frontmatter.BadFrontmatter;

// The reason of a BadFrontmatter, or the tag of what else it was.
export const tagOrReason = (error: Failure): string =>
  Predicate.isTagged(error, "BadFrontmatter") ? error.reason : error._tag;

export const at = <A>(list: ReadonlyArray<A>, n: number): A => {
  const found = list[n % list.length];

  return found === undefined ? expect.unreachable("an empty list") : found;
};

export const missing = (
  checked: ReadonlyArray<string>,
  wanted: ReadonlyArray<string>,
): ReadonlyArray<string> => wanted.filter((id) => !checked.includes(id));

/** A reading that failed in a law, under the label of what it read. */
class LawFailed extends Schema.TaggedError<LawFailed, { readonly brand: unique symbol }>()(
  "LawFailed",
  {
    message: Schema.String,
  },
) {}

// A reading that failed names which file and shape it was, since a property run only reports the drawn input.
export const labeled = <A, E extends { readonly message: string }, R>(
  label: string,
  effect: Effect.Effect<A, E, R>,
) => Effect.mapError(effect, (error) => new LawFailed({ message: `${label}: ${error.message}` }));

export const writeOk = <S extends Schema.Codec<unknown, unknown>>(
  data: S["Type"],
  body: string,
  schema: S,
  label: string,
): string => {
  const written = Frontmatter.write({ data, body }, schema);

  if (Result.isFailure(written)) {
    return expect.unreachable(`${label}: write refused its own data: ${written.failure.message}`);
  }

  return written.success;
};

export const roundTrip = Effect.fnUntraced(function* <S extends Schema.Codec<unknown, unknown>>(
  label: string,
  schema: S,
  data: S["Type"],
  body: string,
): Effect.fn.Return<void, LawFailed> {
  const text = writeOk(data, body, schema, label);
  const file = yield* labeled(label, Frontmatter.read(text, schema));

  deepStrictEqual(file.data, data, `${label}: data`);
  strictEqual(file.body, body, `${label}: body`);
});

// F1's round trips over one run's variants, in parts that are laws of their own with 300 runs each: S1 over the data variants, S1 over the body
// variants, and each other shape over the data variants. A run that is not `wide` leaves out the long fixed pieces of the pools, which every run
// draws alike.
type Variant = ReturnType<typeof Support.dataVariants>[number];

export const BODY_ONLY = ["t", "u", "v"];

// Each other shape holds the same texts as S1, in the fields of a Struct.
export const SHAPES = [
  {
    name: "S2",
    check: (run: Support.Run, variant: Variant) =>
      roundTrip(
        `S2 ${variant.group}`,
        Support.S2,
        Support.s2Data(run, variant.pools),
        variant.body,
      ),
  },
  {
    name: "S3 and S3 date",
    check: (run: Support.Run, variant: Variant) =>
      Effect.gen(function* () {
        yield* roundTrip(
          `S3 ${variant.group}`,
          Support.S3,
          Support.s3Data(run, variant.pools),
          variant.body,
        );
        yield* roundTrip(
          `S3 date ${variant.group}`,
          Support.S3Date,
          Support.s3DateData(run, variant.pools),
          variant.body,
        );
      }),
  },
  {
    name: "S4",
    check: (run: Support.Run, variant: Variant) =>
      roundTrip(
        `S4 ${variant.group}`,
        Support.S4,
        Support.s4Data(run, variant.pools),
        variant.body,
      ),
  },
  {
    name: "S5",
    check: (run: Support.Run, variant: Variant) =>
      roundTrip(
        `S5 ${variant.group}`,
        Support.S5,
        Support.s5Data(run, variant.pools),
        variant.body,
      ),
  },
];

export const inShape = (shape: (typeof SHAPES)[number], run: Support.Run, wide: boolean) =>
  Effect.gen(function* () {
    for (const variant of Support.dataVariants(run.seeds, wide)) {
      yield* shape.check(run, variant);
    }
  });
