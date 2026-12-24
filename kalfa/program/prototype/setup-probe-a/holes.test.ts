// The smallest programs that type-check, with no `any`, no cast and no `!`, and still get past binding. This file is typechecked as it is.
import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { Effect, Layer, Result } from "effect";

import {
  implementEach,
  implementGiven,
  implementNames,
  implementOf,
  implementTable,
  privately,
} from "./lib.ts";
import { runLives } from "./run.ts";
import { Box, box, ok, Pair, pair, Twin } from "./small.ts";

/** The real bind, with the types on. */
const bind = <const S extends Program.Setup<typeof pair>>(
  implementation: Program.Implementation<typeof pair, S>,
): Result.Result<unknown, Program.InvalidProgram> =>
  Program.bind({ declaration: pair, implementation });

let setups = 0;
const setup = <A>(make: () => A) =>
  Effect.sync(() => {
    setups++;
    return make();
  });

/** Loses `second` in front of the compiler: a property may be read as optional, and an optional one may be deleted. */
const lost = <T extends { second: typeof ok }>(record: T): T => {
  const loose: { second?: typeof ok } = record;
  delete loose.second;
  return record;
};
const whole = () => ({ first: ok, second: ok });

const holes = {
  // A1
  "of: a missing handler": bind(
    implementOf(
      Pair,
      setup(() => Pair.of({ inputs: lost(whole()) })),
    ),
  ),
  "of: one too many": bind(
    implementOf(
      Pair,
      setup(() => {
        const wide = { ...whole(), typo: ok };
        const inputs: ReturnType<typeof whole> = wide;
        return Pair.of({ inputs });
      }),
    ),
  ),
  "of: the table of a twin": bind(
    implementOf(
      Pair,
      setup(() => Twin.of({ inputs: whole() })),
    ),
  ),
  // A2 names
  "names: the list is right, the table is not": bind(
    implementNames(
      Pair,
      { inputs: ["first", "second"] },
      setup(() => Pair.of({ inputs: lost(whole()) })),
    ),
  ),
  // A2 table
  "table: another table when it is real": bind(
    implementTable(
      Pair,
      setup(() => ({ quick: false })),
      ({ quick }) => Pair.of({ inputs: quick ? whole() : lost(whole()) }),
    ),
  ),
  // A2 each
  "each: the entry makes no handler": bind(
    implementEach(pair, setup(whole), {
      inputs: { first: ({ first }) => first, second: (use) => lost({ ...use }).second },
    }),
  ),
  // A2 given and yield have no hole for a name. What setup made can still lack something.
  "given: setup made less than it says": bind(
    implementGiven(
      pair,
      setup(() => lost(whole())),
      {
        inputs: { first: ok, second: (_data, _given, use) => use.second() },
      },
    ),
  ),
  "yield: setup made less than it says": bind(
    (() => {
      const mine = privately(setup(() => lost(whole())));
      return Program.implement(pair, {
        inputs: { first: ok, second: () => Effect.flatMap(mine, (use) => use.second()) },
      });
    })(),
  ),
  // Today's closure has the same trouble, in a module's own code.
  "today: a module's record holds less than it says": bind(
    (() => {
      const use = lost(whole());
      return Program.implement(pair, { inputs: { first: ok, second: () => use.second() } });
    })(),
  ),
};
/** The same mistakes in today's shape. */
const control = {
  "today: a missing handler": bind(Program.implement(pair, { inputs: lost(whole()) })),
  "today: one too many": bind(Program.implement(pair, { inputs: { ...whole(), typo: ok } })),
  "today: the implementation of a twin": bind(
    Program.implement(Twin.declaration, { inputs: whole() }),
  ),
};

const layer = Layer.succeed(Box, { contract: box, call: () => Effect.succeed(1) });
const message = () => ({ _tag: "second", data: { n: 1 } });
it.effect("each hole is accepted by the real bind and shows only at the first message", () =>
  Effect.gen(function* () {
    for (const [name, bound] of Object.entries(holes)) {
      expect(Result.isSuccess(bound), name).toBe(true);
      expect(setups, name).toBe(0);
      const run = yield* runLives(Result.getOrThrow<unknown, unknown>(bound), [], layer, [
        [message],
      ]);
      console.log(
        `${name} | bind accepted | setup ${setups} | records ${run.saved.length} | ${run.exits[0]}`,
      );
      expect(run.exits[0], name).toMatch(/^die /u);
      setups = 0;
    }
    for (const [name, bound] of Object.entries(control)) {
      expect(Result.isFailure(bound), name).toBe(true);
      if (Result.isFailure(bound))
        console.log(
          `${name} | bind refused ${bound.failure.reason} ${bound.failure.path.join(".")}`,
        );
    }
  }),
);
