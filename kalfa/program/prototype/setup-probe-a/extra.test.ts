// What the case table does not ask: handlers written apart, a supervised restart, outputs read before any message, and what a stand-in refuses.
import { expect, expectTypeOf, it } from "@effect/vitest";
import { Journal, Program, State } from "@kalfa/program";
import { SupervisorMemory } from "@kalfa/program/memory";
import { Effect, Layer, Result, Schedule, Schema, Stream } from "effect";

import { memoryText } from "../../src/internal/journal.ts";
import { partsOf } from "../../src/internal/parts.ts";
import { bootLife, mintPid } from "../../src/internal/process.ts";
import { on, placeIn } from "../../src/laws/support.test-support.ts";
import {
  decl,
  implementEach,
  implementGiven,
  implementNames,
  implementOf,
  implementTable,
  privately,
} from "./lib.ts";
import { runLives } from "./run.ts";
import { Box, box, Pair, pair } from "./small.ts";

const layer = Layer.succeed(Box, { contract: box, call: () => Effect.succeed(1) });
const Total = State.make("total", { schema: Schema.Int, defaultValue: () => 0 });
const shown = Program.make("shown", {
  args: {},
  inputs: { go: Schema.Struct({ n: Schema.Int }).annotate({ actions: [] }) },
  events: {},
  outputs: { total: Schema.Int },
  startup: { actions: [] },
  needs: [{ service: Box, contract: box }],
});
const Shown = decl(shown);

/** One program, written in each form, that adds `n` through a private closure. `ran` counts setups and `broken` lets the first step die. */
const write = () => {
  const count = { setup: 0, broken: 0 };
  const setup = Effect.gen(function* () {
    count.setup++;
    const { call } = yield* Box;
    const add = (n: number) =>
      Effect.gen(function* () {
        yield* call({});
        if (count.broken-- > 0) return yield* Effect.die("broken");
        yield* Total.update((total) => total + n);
      });
    return { add };
  });
  const outputs = () => Effect.map(Total, (total) => ({ total }));
  const mine = privately(setup);
  const made = Effect.map(setup, ({ add }) =>
    Shown.of({ inputs: { go: ({ n }) => add(n) }, outputs }),
  );
  const bind = <const S extends Program.Setup<typeof shown>>(
    implementation: Program.Implementation<typeof shown, S>,
  ) => Result.getOrThrow(Program.bind({ declaration: shown, implementation }));
  const forms = {
    of: bind(implementOf(Shown, made)),
    names: bind(implementNames(Shown, { inputs: ["go"], rest: ["outputs"] }, made)),
    table: bind(
      implementTable(Shown, setup, ({ add }) =>
        Shown.of({ inputs: { go: ({ n }) => add(n) }, outputs }),
      ),
    ),
    given: bind(
      implementGiven(shown, setup, { inputs: { go: ({ n }, _given, { add }) => add(n) }, outputs }),
    ),
    each: bind(
      implementEach(shown, setup, {
        inputs: {
          go:
            ({ add }) =>
            ({ n }) =>
              add(n),
        },
        outputs: () => outputs,
      }),
    ),
    yield: bind(
      Program.implement(shown, {
        inputs: { go: ({ n }) => Effect.flatMap(mine, ({ add }) => add(n)) },
        outputs,
      }),
    ),
    "yield, setup not kept": bind(
      Program.implement(shown, {
        inputs: { go: ({ n }) => Effect.flatMap(setup, ({ add }) => add(n)) },
        outputs,
      }),
    ),
  };
  return { count, forms };
};
const go = (n: number) => ({ _tag: "go", data: { n } }) as const;

it.effect(
  "E2 a host that reads the outputs before any message",
  () =>
    Effect.gen(function* () {
      const { count, forms } = write();
      for (const [form, program] of Object.entries(forms)) {
        count.setup = 0;
        const opened = yield* placeIn(memoryText(), "journal/present");
        const pid = yield* mintPid;
        const life = yield* bootLife(
          partsOf(program),
          { args: undefined, hasArgs: false },
          opened,
          {
            self: { name: "shown", pid },
            ready: Effect.void,
          },
        ).pipe(Effect.provide(Layer.merge(on(opened), layer)));
        const value = yield* life.present.pipe(
          Effect.provide(layer as Layer.Layer<any>),
        ) as Effect.Effect<unknown>;
        console.log(`E2 ${form} | ${JSON.stringify(value)} | setup ${count.setup}`);
      }
    }).pipe(Effect.scoped) as Effect.Effect<void>,
);

it.effect(
  "E3 a supervised restart runs setup again, and a wake with no message does not run it",
  () =>
    Effect.gen(function* () {
      const { count, forms } = write();
      for (const [form, program] of Object.entries(forms)) {
        count.setup = 0;
        count.broken = 1;
        const outputs = yield* Stream.make(go(1), go(2), go(3)).pipe(
          Program.supervise(program, { restart: Schedule.recurs(1) })(),
          Stream.runCollect,
          Effect.provide(Layer.mergeAll(Journal.layerMemory, SupervisorMemory.layer, layer)),
        );
        const supervised = count.setup;
        count.setup = 0;
        count.broken = 0;
        yield* runLives(program, [], layer, [[]]);
        console.log(
          `E3 ${form} | shown ${JSON.stringify(outputs)} | setup ${supervised} | on an empty wake ${count.setup}`,
        );
        expect(outputs).toEqual([{ total: 1 }, { total: 3 }, { total: 6 }]);
        expect(count.setup).toBe(0);
      }
    }),
);

it("E4 the stand-in of `table` refuses a good program that uses a private value while the table is made", () => {
  const setup = Effect.succeed({ label: "a", share: () => Effect.void });
  const used = implementTable(Pair, setup, ({ label, share }) => {
    const loud = label.toUpperCase();
    return Pair.of({ inputs: { first: share, second: () => Effect.log(loud) } });
  });
  const bound = Program.bind({ declaration: pair, implementation: used });
  expect(Result.isFailure(bound)).toBe(true);
  if (Result.isFailure(bound))
    console.log("E4 table | refused", bound.failure.reason, bound.failure.path.join("."));
  // The other way: a value that is only looked at is taken as true, so the wrong branch is read.
  const branch = (record: { readonly on: boolean }) =>
    Program.bind({
      declaration: pair,
      implementation: implementTable(Pair, Effect.succeed(record), ({ on: isOn }) =>
        isOn
          ? Pair.of({ inputs: { first: () => Effect.void, second: () => Effect.void } })
          : (undefined as never),
      ),
    });
  expect(Result.isSuccess(branch({ on: false }))).toBe(true);
});

it("E5 a handler that is inherited or read through a getter is refused, as today", () => {
  const ok = () => Effect.void;
  const odd = [
    Object.assign(Object.create({ second: ok }) as { second: typeof ok }, { first: ok }),
    {
      first: ok,
      get second() {
        return ok;
      },
    },
  ];
  const setup = Effect.void;
  for (const inputs of odd)
    for (const [form, implementation] of Object.entries({
      today: Program.implement(pair, { inputs }),
      table: implementTable(Pair, setup, () => Pair.of({ inputs })),
      given: implementGiven(pair, setup, { inputs }),
    })) {
      const bound = Program.bind({ declaration: pair, implementation } as {
        declaration: typeof pair;
        implementation: ReturnType<typeof first>;
      });
      expect(Result.isFailure(bound) && bound.failure.path, form).toEqual(["inputs", "second"]);
    }
  function first() {
    return Program.implement(pair, { inputs: { first: ok, second: ok } });
  }
});

it("V2 type: what setup made is inferred, also when setup is written apart, and handlers apart need a written type", () => {
  const setup = Effect.gen(function* () {
    const { call } = yield* Box;
    return { size: 1, call };
  });
  implementGiven(pair, setup, {
    inputs: {
      first: (data, _given, use) => {
        expectTypeOf(data).toEqualTypeOf<{ readonly n: number }>();
        expectTypeOf(use.size).toEqualTypeOf<number>();
        return Effect.asVoid(use.call({}));
      },
      second: () => Effect.void,
    },
  });
  implementEach(pair, setup, {
    inputs: {
      first: (use) => (data) => {
        expectTypeOf(data).toEqualTypeOf<{ readonly n: number }>();
        expectTypeOf(use.size).toEqualTypeOf<number>();
        return Effect.asVoid(use.call({}));
      },
      second: () => () => Effect.void,
    },
  });
  implementTable(Pair, setup, ({ size }) => {
    expectTypeOf(size).toEqualTypeOf<number>();
    return Pair.of({
      inputs: {
        first: (data) => {
          expectTypeOf(data).toEqualTypeOf<{ readonly n: number }>();
          return Effect.void;
        },
        second: () => Effect.void,
      },
    });
  });
  // Setup and table in one Effect, apart from `implement`: `.of` knows its declaration, so nothing is written by hand.
  const whole = Effect.map(setup, ({ call }) =>
    Pair.of({
      inputs: {
        first: (data) => {
          expectTypeOf(data).toEqualTypeOf<{ readonly n: number }>();
          return Effect.asVoid(call({}));
        },
        second: () => Effect.void,
      },
    }),
  );
  implementOf(Pair, whole);
});
