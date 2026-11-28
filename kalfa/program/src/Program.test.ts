// R1 to R7 and R9: what a program does when it runs, checked against a plain model that folds the same steps with no tea and no Effect. They run in
// memory on every pull request: the only journal is memory, and no law starts anything real. Every drawn run applies every class the plan names (see
// `Program.test-support.ts`), so no run can pass on less.
import { isDeepStrictEqual } from "node:util";
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Predicate, Schema, Stream } from "effect";
import { Journal, Program, State } from "./index.ts";
import {
  argsProgram,
  bareProgram,
  beforeEnd,
  changes,
  collect,
  draws,
  effectProgram,
  endedAs,
  endings,
  endingWith,
  execute,
  expected,
  Go,
  type Observed,
  okSteps,
  Plain,
  processSteps,
  recording,
  SEED,
  stepsProgram,
  word,
} from "./Program.test-support.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

/** The generator-step program's run call, for `execute`. */
const generator = (reads: Array<Array<number>>) => stepsProgram(reads)();

/** The Effect-step program's run call, for `execute`. */
const effectful = (reads: Array<Array<number>>) => effectProgram(reads)();

/** The laws' shared check: the run did what the plain model says. */
const agree = (seen: Observed, want: ReturnType<typeof expected>, label: string) => {
  expect(seen.outputs, `${label}: the outputs`).toEqual(want.outputs);
  expect(seen.reads, `${label}: what each step read`).toEqual(want.reads);
  expect(changes(seen.saves), `${label}: what was saved`).toEqual(changes(want.models));
  expect(endedAs(seen.exit, want.end), `${label}: how the run ended, ${JSON.stringify(want.end)}`).toBe(true);
};

// R1. Plant: read from the Model and not the step's buffer, and (b) is red; save one result message per write, keeping the first, and (c) is red;
// let `update` start from the value before the step, and (d) is red; save a state's default at its first read, and (g) is red, the save holds a name
// never written; skip outputs for a step with no writes, and (l) is red; emit an output at start, and (a) is red; keep a failed step's writes, and (e)
// is red.
it.effect.prop(
  "R1 property: steps agree with the plain model: one output after each step that ended well and none before the first, a read sees the step's own writes, and a typed failure ends the stream with that error and keeps none of the step's writes",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const ok = okSteps(draw);
      const messages = [...ok, ...endingWith(draw, endings(draw).fail, "fail", ok.length)];
      const seen = yield* execute(generator, messages);

      agree(seen, expected("steps", messages), "a run that ends with a typed failure");
      expect(seen.outputs.length, "one output for each step that ended well, and none for the one that failed").toBe(
        ok.length,
      );

      // (a) an empty input stream shows nothing and saves nothing
      const none = yield* execute(generator, []);

      expect(none.outputs, "no output before the first step").toEqual([]);
      expect(changes(none.saves), "and nothing saved").toEqual([]);
      expect(endedAs(none.exit, { kind: "done" }), "and the stream ends well").toBe(true);
    }),
  check(200),
);

// R2. Plant: catch a step's defect and go on to the next message, and (f) is red; save the value unencoded when encoding fails, and (i) is red; delete
// the per-process name check, and (m) is red.
it.effect.prop(
  "R2 property: defects end the process: a step that dies ends the stream with that same defect, a write its schema cannot encode ends it as a defect, a second declaration of a used name dies at its first touch, and none of that step's writes is shown or saved",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const prefix = beforeEnd(draw);
      const ends = endings(draw);

      const runs = [
        ["a step that dies", endingWith(draw, ends.die, "die", prefix.length)],
        ["a write its schema cannot encode", endingWith(draw, ends.unencodable, "ok", prefix.length)],
        ["a second declaration of a used name", endingWith(draw, ends.clash, "ok", prefix.length)],
      ] as const;

      for (const [label, last] of runs) {
        const messages = [...prefix, ...last];
        const seen = yield* execute(generator, messages);

        agree(seen, expected("steps", messages), label);
        expect(seen.outputs.length, `${label}: the steps before it are shown, and it and the one after are not`).toBe(
          prefix.length,
        );
      }
    }),
  check(100),
);

// R3. Plant: save decoded values, and (h) is red; delete the decode at read, and (h) is red, the read gives text; fold each write as its own message, and
// (c) is red, two saves for one step.
it.effect.prop(
  "R3 property: the Model is one record of encoded values: after each step that ended well there is exactly one new save when the step changed anything and none when it did not, it holds one key per state written so far in its encoded form, and a read gives back the decoded value",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const messages = okSteps(draw);
      const want = expected("steps", messages);
      const seen = yield* execute(generator, messages);

      expect(seen.outputs.length, "one output for each step").toBe(messages.length);
      expect(seen.reads, "a read gives back the decoded value").toEqual(want.reads);

      let counted = 0;
      let before = {};

      for (const [index, savedAt] of seen.savedAt.entries()) {
        const upto = changes(seen.saves.slice(0, savedAt));
        const model = want.models[index] ?? {};
        const moved = !isDeepStrictEqual(model, before);

        expect(upto.length - counted, `step ${index}: one save when it changed something, none when it did not`).toBe(
          moved ? 1 : 0,
        );

        if (moved) {
          expect(upto.at(-1), `step ${index}: one key per state written so far, in its encoded form`).toEqual(model);
        }

        counted = upto.length;
        before = model;
      }
    }),
  check(200),
);

// R4. Plant: keep one buffer per declaration at module level, and (j) is red; make the memory layer open one place for every process, and (j) and (k)
// are red.
it.effect.prop(
  "R4 property: each process has its own values: two processes of one program, and a second program that uses the same declarations, run side by side under one journal, and each one's outputs follow the plain model for its own messages alone",
  { first: draws, second: draws, third: draws },
  ({ first, second, third }) =>
    Effect.gen(function* () {
      const lists = [processSteps(first, 0), processSteps(second, 1), processSteps(third, 2)] as const;
      const names = ["steps", "steps", "other"] as const;
      const reads: Array<Array<Array<number>>> = [[], [], []];
      const world = recording();

      const outputs = yield* Effect.all(
        [
          collect(stepsProgram(reads[0] ?? [], names[0])(), lists[0]),
          collect(stepsProgram(reads[1] ?? [], names[1])(), lists[1]),
          collect(stepsProgram(reads[2] ?? [], names[2])(), lists[2]),
        ],
        { concurrency: "unbounded" },
      ).pipe(Effect.provide(world.layer));

      const wants = lists.map((list, index) => expected(names[index] ?? "", list));

      for (const [index, want] of wants.entries()) {
        expect(outputs[index], `process ${index}: its own outputs`).toEqual(want.outputs);
        expect(reads[index], `process ${index}: what its own steps read`).toEqual(want.reads);
      }

      const saved = (all: ReadonlyArray<ReadonlyArray<Record<string, unknown>>>) =>
        all.map((place) => JSON.stringify(changes(place))).toSorted();

      expect(saved(world.places), "each process saved its own Models in its own place").toEqual(
        saved(wants.map((want) => want.models)),
      );
    }),
  check(100),
);

// R5. Plant: treat every step's result as a generator, and (n) is red.
it.effect.prop(
  "R5 property: a function that gives an Effect is a step too: the same steps written that way give the same outputs and saves as the generator form",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const messages = okSteps(draw);
      const want = expected("steps", messages);
      const asGenerator = yield* execute(generator, messages);
      const asEffect = yield* execute(effectful, messages);

      agree(asEffect, want, "the Effect form");
      expect(asEffect.outputs, "the same outputs").toEqual(asGenerator.outputs);
      expect(changes(asEffect.saves), "the same saves").toEqual(changes(asGenerator.saves));
    }),
  check(100),
);

// R6. Plant: pass the args only to steps, and the outputs line is red.
it.effect.prop(
  "R6 property: args reach the step and the outputs: each step and each outputs run is handed exactly the args the process was started with, and a program with no args is handed no args key",
  {
    args: Arbitrary.all({
      label: word,
      size: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: -99, maximum: 99 }))),
    }),
    count: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 }))),
  },
  ({ args, count }) =>
    Effect.gen(function* () {
      const messages = Array.from({ length: count }, (_, id) => Go.make({ id, ops: [], ending: "ok" }));
      const given = { steps: [], outputs: [] };
      const bare = { steps: [], outputs: [] };

      const shown = yield* Stream.fromIterable(messages).pipe(argsProgram(given)(args), Stream.runCollect);

      expect(given.steps, "each step was handed the args").toEqual(messages.map(() => ({ args })));
      expect(given.outputs, "each outputs run was handed the args").toEqual(messages.map(() => ({ args })));
      expect(shown, "and the outputs showed them").toEqual(messages.map(() => args));

      yield* Stream.fromIterable(messages).pipe(bareProgram(bare)(), Stream.runCollect);

      expect(bare.steps, "a step of a program with no args is handed no args key").toEqual(messages.map(() => ({})));
      expect(bare.outputs, "and neither are its outputs").toEqual(messages.map(() => ({})));
    }).pipe(Effect.provide(Journal.layerMemory)),
  check(100),
);

// R7. Plant: emit outputs only when the whole struct changes, by value, and the repeat line is red.
it.effect(
  "R7 scenario: several outputs are one struct, and a reader of one field sees it change only when it does",
  () => {
    // scenario: four messages, two of which change only the mode, and one of which changes nothing; no generated input says what a reader of one field wants.
    const Seen = State.make("seen", { schema: Schema.Int, defaultValue: () => 0 });
    const Mode = State.make("mode", { schema: Schema.String, defaultValue: () => "idle" });
    const Tick = Schema.TaggedStruct("tick", {});
    const Switch = Schema.TaggedStruct("switch", { to: Schema.String });

    const dial = Program.make("dial").pipe(
      Program.inputs(Schema.Union([Tick, Switch]), function* (message) {
        if (Predicate.isTagged(message, "switch")) {
          yield* Mode.set(message.to);
        } else {
          yield* Seen.update((value) => value + 1);
        }
      }),
      Program.outputs(Schema.Struct({ seen: Schema.Int, mode: Schema.String }), function* () {
        const seen = yield* Seen;
        const mode = yield* Mode;

        return { seen, mode };
      }),
    );

    const messages = [Tick.make({}), Switch.make({ to: "a" }), Switch.make({ to: "a" }), Tick.make({})];

    return Effect.gen(function* () {
      const all = yield* Stream.fromIterable(messages).pipe(dial(), Stream.runCollect);

      const seen = yield* Stream.fromIterable(messages).pipe(
        dial(),
        Stream.map((output) => output.seen),
        Stream.changes,
        Stream.runCollect,
      );

      expect(all, "one struct after each step, a repeat included").toEqual([
        { seen: 1, mode: "idle" },
        { seen: 1, mode: "a" },
        { seen: 1, mode: "a" },
        { seen: 2, mode: "a" },
      ]);
      expect(seen, "a reader of `seen` sees it change twice, and the mode-only steps are nothing to it").toEqual([
        1, 2,
      ]);
    }).pipe(Effect.provide(Journal.layerMemory));
  },
);

// R9. Plant: add a `reset` to the declaration, and the keys are red.
it("R9 scenario: a state has no reset and no delete: a declaration's own keys are exactly its name, schema, first value, set and update", () => {
  // scenario: one declaration; no generated input says what a declaration may do.
  expect(Object.keys(Plain).toSorted()).toEqual(["defaultValue", "name", "schema", "set", "update"]);
});
