// R1 to R7, R9 and E1 to E4: what a program does when it runs, checked against a plain model that folds the same steps with no tea and no Effect. They run in
// memory on every pull request: the only journal is memory, and no law starts anything real. Every drawn run applies every class the plan names (see
// `Program.test-support.ts`), so no run can pass on less.
import { isDeepStrictEqual } from "node:util";

import { expect, it } from "@effect/vitest";
import { Arbitrary, Cause, Effect, Exit, Layer, Predicate, Schema, Stream } from "effect";

import { Journal, Program, State } from "./index.ts";
import {
  argsProgram,
  bareProgram,
  beforeEnd,
  changes,
  collect,
  defectMessage,
  draws,
  effectProgram,
  endedAs,
  endings,
  endingWith,
  execute,
  expected,
  Go,
  handedAnything,
  hearing,
  type Observed,
  okSteps,
  Plain,
  processSteps,
  quietProgram,
  reasons,
  SEED,
  stepsProgram,
  twinnings,
  twinSteps,
  typedSteps,
  usedAlone,
  word,
  writingOutputs,
} from "./Program.test-support.ts";
import { recording } from "./Recording.test-support.ts";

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
  expect(
    endedAs(seen.exit, want.end),
    `${label}: how the run ended, ${JSON.stringify(want.end)}`,
  ).toBe(true);
};

// R1. Plant: read from the Model and not the step's buffer, and (b) is red; save one result message per write, keeping the first, and (c) is red;
// let `update` start from the value before the step, and (d) is red; save a state's default at its first read, and (g) is red, the save holds a name
// never written; skip outputs for a step with no writes, and (l) is red; emit an output at start, and (a) is red. A typed failure's ending, and its
// plant (keep a failed step's writes), moved to E1.
it.effect.prop(
  "R1 property: steps agree with the plain model: one output after each step that ended well and none before the first, and a read sees the step's own writes",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const messages = okSteps(draw);
      const seen = yield* execute(generator, messages);

      agree(seen, expected("steps", messages), "a run whose steps all end well");
      expect(seen.outputs.length, "one output for each step").toBe(messages.length);

      // (a) an empty input stream shows nothing and saves nothing
      const none = yield* execute(generator, []);

      expect(none.outputs, "no output before the first step").toEqual([]);
      expect(changes(none.saves), "and nothing saved").toEqual([]);
      expect(endedAs(none.exit, { kind: "done" }), "and the stream ends well").toBe(true);
    }),
  check(200),
);

// E1. Plant: emit outputs after a failed step, and (t) is red; fold a failed step's writes, and (w) is red; never clear the kept failure after reading
// it, and (r) is red, the good step after two failed ones is taken as failed; sort `Cause.hasInterrupts` before `Cause.hasFails`, and (i) is red; fail
// the stream at its end when a step failed, and (g) is red.
it.effect.prop(
  "E1 property: a typed error is reported and the process goes on: the stream ends well, it emits one output after each step that ended well and none after a failed one, each as the plain model says with a failed step's writes skipped, no save holds them, and the reporter hears each failed step's error exactly once, in order, and nothing else",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const messages = typedSteps(draw);
      const want = expected("steps", messages);
      const seen = yield* execute(generator, messages);

      agree(seen, want, "a run whose steps end well or fail typed");
      expect(want.end, "the plain model goes on to the end too").toEqual({ kind: "done" });
      expect(
        seen.outputs.length,
        "one output for each step that ended well, and none for a failed one",
      ).toBe(messages.filter((message) => message.ending === "ok").length);
      expect(
        seen.heard,
        "the reporter hears each failed step's Cause once, in order, and nothing else",
      ).toEqual(want.reported);
      expect(want.reported.length, "the run has failed steps").toBe(
        messages.filter((message) => message.ending !== "ok").length,
      );
    }),
  check(200),
);

/** The reasons of the Cause a run ended with, or none when it ended well. */
const ended = (exit: Exit.Exit<unknown, unknown>): ReadonlyArray<string> =>
  Exit.isFailure(exit) ? reasons(exit.cause) : [];

// E2. Plant: end with the step's Cause untouched, and (m) and (n) are red, a `fail` is left; drop the Fails in place of electing them, and (m) and
// (n) are red, a reason short; squash the Cause to one defect, and (m) and (n) are red; rebuild the Cause from its Fails and Dies only, and (n) is
// red, its interrupt is gone; sort `Cause.hasFails` before `Cause.hasDies`, and (m) is red, it is reported and the run goes on; report every failure
// the engine's sink hears, and (d) is red; elect only the first Fail, and (f) is red, the second typed error is left.
it.effect.prop(
  "E2 property: a defect ends the process, and a typed error beside it is a defect too: a step whose Cause holds a defect, alone, beside a typed error and an interrupt, or beside two typed errors, ends the stream with that step's reasons in order, each typed error now a defect that holds the same error, no output follows it, no later step runs, nothing of it is saved, and the reporter hears nothing",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const prefix = beforeEnd(draw);
      const id = prefix.length;
      const ops = endings(draw).die;

      const runs = [
        { ending: "failAndDie", cause: [`die refused ${id}`, `die defect ${id}`] },
        {
          ending: "failInterruptAndDie",
          cause: [`die refused ${id}`, "interrupt", `die defect ${id}`],
        },
        {
          ending: "failFailAndDie",
          cause: [`die refused ${id}`, `die refused ${id + 1000}`, `die defect ${id}`],
        },
        { ending: "die", cause: [`die defect ${id}`] },
        { ending: "throw", cause: [`die Error: defect ${id}`] },
      ] as const;

      for (const { ending, cause } of runs) {
        const all = [...prefix, ...endingWith(draw, ops, ending, id)];
        const seen = yield* execute(generator, all);
        const label = `a step that ends with ${ending}`;

        agree(seen, expected("steps", all), label);
        expect(
          ended(seen.exit),
          `${label}: the stream ends with the step's reasons in order, each typed error a defect`,
        ).toEqual(cause);
        expect(
          Exit.isFailure(seen.exit) && Cause.hasFails(seen.exit.cause),
          `${label}: no typed error is left`,
        ).toBe(false);
        expect(
          seen.outputs.length,
          `${label}: the steps before it are shown, and it and the one after are not`,
        ).toBe(prefix.length);
        expect(seen.reads.length, `${label}: no step after it runs`).toBe(
          ending === "throw" ? id : id + 1,
        );
        expect(seen.heard, `${label}: the reporter hears nothing`).toEqual([]);
      }
    }),
  check(100),
);

/** The typed error of E4's step: the ticket's own. */
class Busy extends Schema.TaggedError<Busy, { readonly brand: unique symbol }>()("Busy", {
  id: Schema.Int,
}) {}

/** E4's program: its one step fails with a typed error beside a defect in one Cause, and keeps the error it made. */
const busyProgram = (made: Array<Busy>) =>
  Program.make("busy").pipe(
    Program.inputs(Schema.Finite, function* () {
      yield* Plain;

      const busy = new Busy({ id: 1 });

      made.push(busy);

      yield* Effect.failCause(Cause.combine(Cause.fail(busy), Cause.die("bad")));
    }),
  );

// E4. Plant: end with the step's Cause untouched, and both are red, each callback gets the `Busy`; elect each Fail to a new `Error` that wraps it,
// and both are red, the first defect is not the step's own `Busy`.
it.effect(
  "scenario: E4, the ticket's own input: a step that fails with a typed error beside a defect never reaches `Stream.mapError` or `Stream.tapError` on the stream, which ends with two defects in order, the very error the step made and then the defect, no typed error, and the reporter hears nothing",
  () =>
    Effect.gen(function* () {
      const tools = {
        mapError: (seen: Array<unknown>) =>
          Stream.mapError((error: never) => {
            seen.push(error);

            return error;
          }),
        tapError: (seen: Array<unknown>) =>
          Stream.tapError((error: never) =>
            Effect.sync(() => {
              seen.push(error);
            }),
          ),
      };

      for (const [tool, wrap] of Object.entries(tools)) {
        const made: Array<Busy> = [];
        const seen: Array<unknown> = [];
        const world = recording();
        const ear = hearing();

        const exit = yield* busyProgram(made)()(Stream.make(0)).pipe(
          wrap(seen),
          Stream.runDrain,
          Effect.provide(world.layer.pipe(Layer.provideMerge(ear.layer))),
          Effect.exit,
        );

        const cause = Exit.isFailure(exit) ? exit.cause : Cause.empty;
        const defects = cause.reasons.map((reason) =>
          Cause.isDieReason(reason) ? reason.defect : reason,
        );

        expect(seen, `${tool}: the callback never runs`).toEqual([]);
        expect(made.length, `${tool}: the step ran once`).toBe(1);
        expect(defects.length, `${tool}: the stream ends with two reasons`).toBe(2);
        expect(defects[0], `${tool}: the first is the very error the step made, as a defect`).toBe(
          made[0],
        );
        expect(defects[1], `${tool}: the second is the defect`).toBe("bad");
        expect(Cause.hasFails(cause), `${tool}: no typed error is left`).toBe(false);
        expect(ear.heard, `${tool}: the reporter hears nothing`).toEqual([]);
      }
    }),
);

// E3. Plant: keep 2126's guard, which turns an interrupt-only Cause back into an interrupt, and (s) is red, an output follows; tell a self-interrupt by
// the step fiber's own id in `Cause.interruptors`, and (c) is red.
it.effect.prop(
  "E3 property: a step that interrupts itself is a defect: a step whose Cause is interrupt-only, by its own interrupt or a joined child's, ends the stream with a defect that names the program and holds the step's Cause, no output follows it, no later step runs, nothing of it is saved, and the reporter hears nothing",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const prefix = beforeEnd(draw);
      const id = prefix.length;

      for (const ending of ["interrupt", "childInterrupted"] as const) {
        const all = [...prefix, ...endingWith(draw, endings(draw).die, ending, id)];
        const seen = yield* execute(generator, all);
        const label = `a step that ends with ${ending}`;

        agree(seen, expected("steps", all), label);
        expect(defectMessage(seen.exit), `${label}: the defect names the program`).toBe(
          "program steps: a step interrupted itself",
        );
        expect(ended(seen.exit), `${label}: the stream ends with that one defect`).toEqual([
          "die Error: program steps: a step interrupted itself",
        ]);
        expect(
          Exit.isFailure(seen.exit) && Cause.hasInterruptsOnly(seen.exit.cause),
          `${label}: the stream does not end as an interrupt`,
        ).toBe(false);
        expect(
          seen.outputs.length,
          `${label}: the steps before it are shown, and it and the one after are not`,
        ).toBe(prefix.length);
        expect(seen.reads.length, `${label}: no step after it runs`).toBe(id + 1);
        expect(seen.heard, `${label}: the reporter hears nothing`).toEqual([]);
      }
    }),
  check(100),
);

// R2. Plant: catch a step's defect and go on to the next message, and (f) is red; save the value unencoded when encoding fails, and (i) is red; delete
// the per-process name check, and (m) is red; give the outputs a name check of their own, and (m) is red where a step or the outputs touch the second
// declaration after the other one; return the step's thrown defect as another one, or drop it, and a step that throws before its Effect is red.
it.effect.prop(
  "R2 property: defects end the process: a step that dies or throws before it gives its Effect ends the stream with that same defect, a write its schema cannot encode ends it as a defect, a second declaration of a used name dies at its first touch whoever touched the first one, and none of that step's writes is shown or saved",
  { draw: draws, twin: twinnings },
  ({ draw, twin }) =>
    Effect.gen(function* () {
      const prefix = beforeEnd(draw);
      const ends = endings(draw);

      const runs = [
        {
          label: "a step that dies",
          messages: endingWith(draw, ends.die, "die", prefix.length),
          make: generator,
        },
        {
          label: "a write its schema cannot encode",
          messages: endingWith(draw, ends.unencodable, "ok", prefix.length),
          make: generator,
        },
        ...(
          [
            ["generator", generator],
            ["Effect", effectful],
          ] as const
        ).map(([form, make]) => ({
          label: `a step in the ${form} form that throws before it gives its Effect`,
          messages: endingWith(draw, ends.die, "throw", prefix.length),
          make,
        })),
      ] as const;

      for (const { label, messages, make } of runs) {
        const all = [...prefix, ...messages];
        const seen = yield* execute(make, all);

        agree(seen, expected("steps", all), label);
        expect(
          seen.outputs.length,
          `${label}: the steps before it are shown, and it and the one after are not`,
        ).toBe(prefix.length);
      }

      const clashing = twinSteps(twin);
      const met = yield* execute(generator, clashing);

      agree(
        met,
        expected("steps", clashing),
        `a second declaration of a used name, first touched by ${twin.first}`,
      );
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

        expect(
          upto.length - counted,
          `step ${index}: one save when it changed something, none when it did not`,
        ).toBe(moved ? 1 : 0);

        if (moved) {
          expect(
            upto.at(-1),
            `step ${index}: one key per state written so far, in its encoded form`,
          ).toEqual(model);
        }

        counted = upto.length;
        before = model;
      }
    }),
  check(200),
);

// R4. Plant: keep one buffer per declaration at module level, and (j) is red; make the memory layer open one place for every process, and (j) and (k)
// are red. Two raw runs of one program under one memory journal are one process (2142), so the program's second process runs under a journal of its
// own, as a second process name gets a log of its own; the second program shares the first's journal, so a layer that mixes places is still red.
it.effect.prop(
  "R4 property: each process has its own values: two processes of one program, each with its own journal, and a second program that uses the same declarations, run side by side under the first's journal, and each one's outputs follow the plain model for its own messages alone",
  { first: draws, second: draws, third: draws },
  ({ first, second, third }) =>
    Effect.gen(function* () {
      const lists = [
        processSteps(first, 0),
        processSteps(second, 1),
        processSteps(third, 2),
      ] as const;
      const names = ["steps", "steps", "other"] as const;
      const reads: Array<Array<Array<number>>> = [[], [], []];
      const world = recording();
      const apart = recording();

      const outputs = yield* Effect.all(
        [
          collect(stepsProgram(reads[0] ?? [], names[0])(), lists[0]),
          collect(stepsProgram(reads[1] ?? [], names[1])(), lists[1]).pipe(
            Effect.provide(apart.layer),
          ),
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

      expect(
        saved([...world.places, ...apart.places]),
        "each process saved its own Models in its own place",
      ).toEqual(saved(wants.map((want) => want.models)));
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
      const messages = Array.from({ length: count }, (_, id) =>
        Go.make({ id, ops: [], ending: "ok" }),
      );
      const given = { steps: [], outputs: [] };
      const bare = { steps: [], outputs: [] };

      const shown = yield* Stream.fromIterable(messages).pipe(
        argsProgram(given)(args),
        Stream.runCollect,
      );

      expect(given.steps, "each step was handed the args").toEqual(messages.map(() => ({ args })));
      expect(given.outputs, "each outputs run was handed the args").toEqual(
        messages.map(() => ({ args })),
      );
      expect(shown, "and the outputs showed them").toEqual(messages.map(() => args));

      yield* Stream.fromIterable(messages).pipe(bareProgram(bare)(), Stream.runCollect);

      expect(bare.steps, "a step of a program with no args is handed no args key").toStrictEqual(
        messages.map(() => ({})),
      );
      expect(bare.outputs, "and neither are its outputs").toStrictEqual(messages.map(() => ({})));
      expect(
        given.steps.every((handed) => "args" in handed),
        "while a program with args is handed the key",
      ).toBe(true);
    }).pipe(Effect.provide(Journal.layerMemory)),
  check(100),
);

// R10. Plant: make the outputs of a program with none give one empty value, and the emitted list is red.
it.effect.prop(
  "R10 property: a program with no outputs emits nothing: its steps run and save as the plain model says, and the stream gives an empty list",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const messages = okSteps(draw);
      const seen = yield* execute((reads) => quietProgram(reads)(), messages);

      expect(seen.outputs, "nothing is emitted").toEqual([]);
      expect(changes(seen.saves), "and the steps saved what the plain model says").toEqual(
        changes(expected("quiet", messages).models),
      );
      expect(endedAs(seen.exit, { kind: "done" }), "and the stream ends well").toBe(true);
    }),
  check(100),
);

// R11. Plant: delete the check that outputs cannot write (the write's `writable` check), and the stream ends well; open the outputs' buffer for writing,
// and the same; make `update` keep its write without going through the buffer's `write`, and the update draws end well.
it.effect.prop(
  "R11 property: outputs that write, by a set or an update, past the types, end the stream as a defect naming the program and the state, and show nothing",
  {
    name: word,
    target: Arbitrary.schema(Schema.Literals(["plain", "text", "whole"])),
    kind: Arbitrary.schema(Schema.Literals(["set", "update"])),
    value: Arbitrary.schema(Schema.Int),
  },
  ({ name, target, kind, value }) =>
    Effect.gen(function* () {
      const message = Go.make({ id: 0, ops: [], ending: "ok" });

      const exit = yield* Stream.make(message).pipe(
        writingOutputs(name, target, kind, value),
        Stream.runCollect,
        Effect.exit,
      );

      expect(defectMessage(exit), `a ${kind}: the defect names the program and the state`).toBe(
        `program ${name}: outputs cannot write ${target}`,
      );
    }).pipe(Effect.provide(Journal.layerMemory)),
  check(100),
);

// R12. Plant: delete the check that a combinator was handed a program, and the call gives a program of nothing.
it.prop(
  "R12 property: a combinator handed something that is no program throws, naming Program.make",
  { label: word },
  ({ label }) => {
    for (const combinator of ["inputs", "outputs"] as const) {
      expect(
        () => handedAnything(combinator, { label }),
        `${combinator} handed a plain record`,
      ).toThrow("not a program made by Program.make");
    }
  },
  check(100),
);

// R13. Plant: delete the check that a state is read inside a step or an outputs run, and the defect loses its message.
it.effect.prop(
  "R13 property: a state used outside any step or outputs run ends as a defect that says so, for every state and every way to use it",
  {
    target: Arbitrary.schema(Schema.Literals(["plain", "text", "whole"])),
    kind: Arbitrary.schema(Schema.Literals(["read", "set", "update"])),
  },
  ({ target, kind }) =>
    Effect.gen(function* () {
      expect(defectMessage(yield* usedAlone(target, kind)), `${kind} of ${target}`).toBe(
        "a state was used outside a step or an outputs run",
      );
    }),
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

    const messages = [
      Tick.make({}),
      Switch.make({ to: "a" }),
      Switch.make({ to: "a" }),
      Tick.make({}),
    ];

    return Effect.gen(function* () {
      const all = yield* Stream.fromIterable(messages).pipe(dial(), Stream.runCollect);

      // A second raw run of the program under the same memory journal would carry on the first's log (2142), so the reader runs on a fresh one.
      const seen = yield* Stream.fromIterable(messages).pipe(
        dial(),
        Stream.map((output) => output.seen),
        Stream.changes,
        Stream.runCollect,
        Effect.provide(Layer.fresh(Journal.layerMemory)),
      );

      expect(all, "one struct after each step, a repeat included").toEqual([
        { seen: 1, mode: "idle" },
        { seen: 1, mode: "a" },
        { seen: 1, mode: "a" },
        { seen: 2, mode: "a" },
      ]);
      expect(
        seen,
        "a reader of `seen` sees it change twice, and the mode-only steps are nothing to it",
      ).toEqual([1, 2]);
    }).pipe(Effect.provide(Journal.layerMemory));
  },
);

// R9. Plant: add a `reset` to the declaration, and the keys are red.
it("R9 scenario: a state has no reset and no delete: a declaration's own keys are exactly its name, schema, first value, set and update", () => {
  // scenario: one declaration; no generated input says what a declaration may do.
  expect(Object.keys(Plain).toSorted()).toEqual([
    "defaultValue",
    "name",
    "schema",
    "set",
    "update",
  ]);
});
