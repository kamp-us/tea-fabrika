// I1 to I6 and IS1: what `Program.init` does when a process starts, checked against the steps' plain model with the init folded as the first message.
// They run on a memory journal on every pull request. Each I1 draw runs in three properties: writing init (b, c, d), quiet init (a, d)
// and empty input (k). For the other properties, every drawn run applies every class that property names (see `Init.test-support.ts`).
import { expect, it } from "@effect/vitest";
import { Cause, Deferred, Effect, Exit, Fiber, Layer, Predicate, Stream } from "effect";

import { Journal, Process } from "./index.ts";
import {
  afterInit,
  busyInit,
  childSeeded,
  collectSeeded,
  failingInit,
  initRecord,
  initTwins,
  quietInit,
  seedFor,
  tags,
  timeline,
  twinRun,
  unencodableInit,
  withInit,
} from "./Init.test-support.ts";
import {
  changes,
  defectMessage,
  draws,
  Go,
  hearing,
  holding,
  type Observed,
  reasons,
  SEED,
  stepsProgram,
  execute,
  expected,
} from "./Program.test-support.ts";
import { recording } from "./Recording.test-support.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

/** The reasons of the Cause a run ended with, or none when it ended well. */
const ended = (exit: Exit.Exit<unknown, unknown>): ReadonlyArray<string> =>
  Exit.isFailure(exit) ? reasons(exit.cause) : [];

/** What the plain model says of an init that ends well and the messages after it: the init folded as the first message, with no output after it. */
const foldedWith = (init: Go, messages: ReadonlyArray<Go>) => {
  const want = expected("steps", [init, ...messages]);

  return {
    ...want,
    outputs: want.outputs.slice(1),
    initReads: want.reads[0] ?? [],
    reads: want.reads.slice(1),
  };
};

/** The checks every run of an init that ended well shares. */
const agree = (
  seen: Observed,
  record: ReturnType<typeof initRecord>,
  want: ReturnType<typeof foldedWith>,
  label: string,
) => {
  expect(record.began, `${label}: init ran once, before any step`).toEqual([0]);
  expect(record.reads, `${label}: what init read, its own writes included`).toEqual([
    want.initReads,
  ]);
  expect(seen.reads, `${label}: what each step read, from what init left`).toEqual(want.reads);
  expect(seen.outputs, `${label}: one output after each step, and none after init`).toEqual(
    want.outputs,
  );
  expect(changes(seen.saves), `${label}: what was saved, init's writes first`).toEqual(
    changes(want.models),
  );
  expect(Exit.isSuccess(seen.exit), `${label}: the stream ends well`).toBe(true);
  expect(seen.heard, `${label}: the reporter hears nothing`).toEqual([]);
};

// I1 (b, c, d). Plant: read the Model and not the buffer inside init, and (b) is red; let `update` in init start from the first value,
// and (c) is red; discard init's writes before the first step, and (d) is red.
it.effect.prop(
  "I1 property: writing init runs once before the first step, sees its own writes, and leaves them for later reads",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const messages = afterInit(draw);
      const init = busyInit(draw);
      const record = initRecord();
      const seen = yield* execute(withInit(init, record), messages);

      agree(seen, record, foldedWith(init, messages), "an init that writes and reads");
    }),
  check(200),
);

// I1 (a, d). Plant: skip init or send the init Cmd on every input message, and the once line is red;
// emit outputs after init, and the none-after-init line is red.
it.effect.prop(
  "I1 property: quiet init runs once before the first step even when it writes nothing",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const messages = afterInit(draw);
      const init = quietInit();
      const record = initRecord();
      const seen = yield* execute(withInit(init, record), messages);

      agree(seen, record, foldedWith(init, messages), "an init that writes nothing");
    }),
  check(200),
);

// I1 (k). Plant: boot init only when a message arrives, and the once line is red.
it.effect.prop(
  "I1 property: empty input still runs init once, saves its writes, and shows nothing",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const init = busyInit(draw);
      const record = initRecord();
      const none = yield* execute(withInit(init, record), []);

      agree(none, record, foldedWith(init, []), "an empty input");
      expect(
        changes(none.saves).length,
        "an empty input: init's writes are saved all the same",
      ).toBe(1);
    }),
  check(200),
);

/** How a failed init ends a run: its reasons, as `reasons` writes them, or the message of the one defect it ends with. */
type Stop =
  | { readonly reasons: ReadonlyArray<string> }
  | { readonly defect: string; readonly interrupted?: true };

// I2. Plant: report init's typed error and read the input, and (e) is red; fail with the whole Cause, interrupt included, and `failAndInterrupt` is red;
// skip `orDie` for a defect, and (r) is red; read the kept failure before waiting for the engine to go idle, and (e) is red; take an interrupt-only
// init as success, and (h) is red; give init a name check of its own, and (i) is red where the twin is touched in init and then in a step.
it.effect.prop(
  "I2 property: a failed init stops the start: no step runs, nothing is shown, nothing is saved past the empty Model, and the reporter hears nothing; a typed error fails the stream with exactly init's typed errors, in order, and no interrupt; a defect, a write that cannot be encoded, a clash, a throw before the Effect, and a typed error beside a defect end it as defects, each typed error turned into a defect with its value; an init that interrupts itself ends it with a defect naming the program, whose cause is init's Cause",
  { draw: draws, twin: initTwins },
  ({ draw, twin }) =>
    Effect.gen(function* () {
      const messages = afterInit(draw);

      const runs: ReadonlyArray<{
        readonly label: string;
        readonly init: Go;
        readonly form: "generator" | "effect";
        readonly stop: Stop;
      }> = [
        {
          label: "a typed error",
          init: failingInit(draw, "fail"),
          form: "generator",
          stop: { reasons: ["fail refused 0"] },
        },
        {
          label: "a typed error beside an interrupt",
          init: failingInit(draw, "failAndInterrupt"),
          form: "generator",
          stop: { reasons: ["fail refused 0"] },
        },
        {
          label: "a typed error in the Effect form",
          init: failingInit(draw, "fail"),
          form: "effect",
          stop: { reasons: ["fail refused 0"] },
        },
        {
          label: "a defect",
          init: failingInit(draw, "die"),
          form: "generator",
          stop: { reasons: ["die defect 0"] },
        },
        {
          label: "a typed error beside a defect",
          init: failingInit(draw, "failAndDie"),
          form: "generator",
          stop: { reasons: ["die refused 0", "die defect 0"] },
        },
        {
          label: "a typed error beside an interrupt and a defect",
          init: failingInit(draw, "failInterruptAndDie"),
          form: "generator",
          stop: { reasons: ["die refused 0", "interrupt", "die defect 0"] },
        },
        {
          label: "two typed errors beside a defect",
          init: failingInit(draw, "failFailAndDie"),
          form: "generator",
          stop: { reasons: ["die refused 0", "die refused 1000", "die defect 0"] },
        },
        {
          label: "a throw before the Effect, generator form",
          init: failingInit(draw, "throw"),
          form: "generator",
          stop: { reasons: ["die Error: defect 0"] },
        },
        {
          label: "a throw before the Effect, Effect form",
          init: failingInit(draw, "throw"),
          form: "effect",
          stop: { reasons: ["die Error: defect 0"] },
        },
        {
          label: "an init that interrupts itself",
          init: failingInit(draw, "interrupt"),
          form: "generator",
          stop: { defect: "program steps: init interrupted itself", interrupted: true },
        },
        {
          label: "an init that joins a child that interrupted itself",
          init: failingInit(draw, "childInterrupted"),
          form: "generator",
          stop: { defect: "program steps: init interrupted itself", interrupted: true },
        },
        {
          label: "a write its schema cannot encode",
          init: unencodableInit(draw),
          form: "generator",
          stop: { defect: "" },
        },
      ];

      for (const { label, init, form, stop } of runs) {
        const record = initRecord();
        const seen = yield* execute(withInit(init, record, form), messages);

        expect(record.began, `${label}: init ran once`).toEqual([0]);
        expect(seen.reads, `${label}: no step runs`).toEqual([]);
        expect(seen.outputs, `${label}: nothing is shown`).toEqual([]);
        expect(changes(seen.saves), `${label}: nothing is saved past the empty Model`).toEqual([]);
        expect(seen.heard, `${label}: the reporter hears nothing`).toEqual([]);
        expect(Exit.isFailure(seen.exit), `${label}: the stream fails`).toBe(true);

        if ("reasons" in stop) {
          expect(
            ended(seen.exit),
            `${label}: the stream ends with init's reasons, in order`,
          ).toEqual(stop.reasons);
        } else {
          const cause = Exit.isFailure(seen.exit) ? seen.exit.cause : Cause.empty;

          expect(Cause.hasFails(cause), `${label}: no typed error is left`).toBe(false);
          expect(Cause.hasDies(cause), `${label}: it ends as a defect`).toBe(true);

          if (stop.defect !== "") {
            expect(defectMessage(seen.exit), `${label}: the defect names the program`).toBe(
              stop.defect,
            );
            expect(ended(seen.exit), `${label}: and it is the one reason`).toEqual([
              `die Error: ${stop.defect}`,
            ]);
          }

          if (stop.interrupted === true) {
            const defect = cause.reasons.find(Cause.isDieReason)?.defect;

            expect(
              Predicate.hasProperty(defect, "cause") &&
                Cause.isCause(defect.cause) &&
                Cause.hasInterruptsOnly(defect.cause),
              `${label}: the defect's cause is init's own, interrupts only`,
            ).toBe(true);
          }
        }
      }

      // (i) two declarations of one name: met inside init, or in init and then in the first step
      const clash = twinRun(twin);
      const record = initRecord();
      const met = yield* execute(withInit(clash.init, record), clash.messages);
      const label = twin.inInit ? "a clash inside init" : "a clash in init and then the first step";

      expect(defectMessage(met.exit), `${label}: the defect names the program and the state`).toBe(
        "program steps: two states are named plain",
      );
      expect(ended(met.exit), `${label}: and it is the one reason`).toEqual([
        "die Error: program steps: two states are named plain",
      ]);
      expect(met.reads.length, `${label}: no step runs past the clash`).toBe(twin.inInit ? 0 : 1);
      expect(met.outputs, `${label}: nothing is shown`).toEqual([]);
      expect(changes(met.saves), `${label}: only what init saved, when it ended well`).toEqual(
        clash.saved,
      );
      expect(met.heard, `${label}: the reporter hears nothing`).toEqual([]);
    }),
  check(200),
);

// I3. Plant: keep a ran-init flag at module level, and the second process's init does not run.
it.effect.prop(
  "I3 property: each process runs its own init: two processes of one program with args, started as two children under two names on one memory journal and fed side by side, and run raw side by side, each on a memory journal of its own, each run their init once with their own args, each one's steps read what the plain model gives for its own init and messages, and each raw run's outputs follow the plain model for its own init and messages",
  { first: draws, second: draws, firstTag: tags, secondTag: tags },
  ({ first, second, firstTag, secondTag }) =>
    Effect.gen(function* () {
      const args = [seedFor(first, firstTag), seedFor(second, secondTag)] as const;
      const lists = [afterInit(first), afterInit(second)] as const;

      /** What each of the two processes noted: its init's record and its steps' reads. */
      const noted = () => ({
        records: [initRecord(), initRecord()] as const,
        reads: [[], []] as [Array<Array<number>>, Array<Array<number>>],
      });

      const children = noted();

      yield* Effect.all(
        [
          childSeeded("seeded/one", children.records[0], children.reads[0], args[0], lists[0]),
          childSeeded("seeded/two", children.records[1], children.reads[1], args[1], lists[1]),
        ],
        { concurrency: "unbounded" },
      ).pipe(Effect.provide(Layer.mergeAll(Journal.layerMemory, Process.layerMemory())));

      // Two raw runs of one program under one memory journal are one process (2142), so each raw run has a journal of its own.
      const raw = noted();
      const outputs = yield* Effect.all(
        [
          collectSeeded(raw.records[0], raw.reads[0], args[0], lists[0]).pipe(
            Effect.provide(Layer.fresh(Journal.layerMemory)),
          ),
          collectSeeded(raw.records[1], raw.reads[1], args[1], lists[1]).pipe(
            Effect.provide(Layer.fresh(Journal.layerMemory)),
          ),
        ],
        { concurrency: "unbounded" },
      );

      for (const [kind, { records, reads }] of [
        ["children", children],
        ["raw", raw],
      ] as const) {
        for (const index of [0, 1] as const) {
          const want = foldedWith(args[index].init, lists[index]);
          const label = `${kind}, process ${index}`;

          expect(
            records[index].began,
            `${label}: its init ran once, before any of its steps`,
          ).toEqual([0]);
          expect(records[index].given, `${label}: its init was handed its own args`).toEqual([
            { args: args[index] },
          ]);
          expect(records[index].reads, `${label}: what its own init read`).toEqual([
            want.initReads,
          ]);
          expect(reads[index], `${label}: what its own steps read`).toEqual(want.reads);
        }
      }

      for (const index of [0, 1] as const) {
        expect(outputs[index], `raw, process ${index}: its own outputs`).toEqual(
          foldedWith(args[index].init, lists[index]).outputs,
        );
      }
    }),
  check(100),
);

// I4. Plant: treat every init body as a generator, and the Effect form is red.
it.effect.prop(
  "I4 property: an init that gives an Effect is an init too: the same init written as a function that gives an Effect gives the same outputs, reads, saves and exit as the generator form, for an init that ends well and one that fails typed",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const messages = afterInit(draw);

      for (const init of [busyInit(draw), busyInit(draw, "fail")]) {
        const asGenerator = initRecord();
        const asEffect = initRecord();
        const fromGenerator = yield* execute(withInit(init, asGenerator, "generator"), messages);
        const fromEffect = yield* execute(withInit(init, asEffect, "effect"), messages);
        const label = `an init that ends with ${init.ending}`;

        expect(asEffect.began, `${label}: the Effect form ran once`).toEqual([0]);
        expect(asEffect.reads, `${label}: and read what the generator form read`).toEqual(
          asGenerator.reads,
        );
        expect(fromEffect.outputs, `${label}: the same outputs`).toEqual(fromGenerator.outputs);
        expect(fromEffect.reads, `${label}: the same step reads`).toEqual(fromGenerator.reads);
        expect(changes(fromEffect.saves), `${label}: the same saves`).toEqual(
          changes(fromGenerator.saves),
        );
        expect(ended(fromEffect.exit), `${label}: the same exit`).toEqual(
          ended(fromGenerator.exit),
        );
        expect(
          Exit.isSuccess(fromEffect.exit),
          `${label}: ending well as the generator form does`,
        ).toBe(Exit.isSuccess(fromGenerator.exit));
      }

      expect(
        (yield* execute(withInit(busyInit(draw), initRecord(), "effect"), messages)).outputs,
        "the Effect form follows the plain model",
      ).toEqual(foldedWith(busyInit(draw), messages).outputs);
    }),
  check(100),
);

// I5. Plant: hand init `{}` always, and the args line is red.
it.effect.prop(
  "I5 property: args reach init: a program with args hands its init exactly the args the process was started with, and a program with no args hands its init no args key",
  { draw: draws, tag: tags },
  ({ draw, tag }) =>
    Effect.gen(function* () {
      const args = seedFor(draw, tag);
      const record = initRecord();

      yield* collectSeeded(record, [], args, afterInit(draw));

      expect(record.given, "init was handed the args").toEqual([{ args }]);
      expect(
        record.given.every(
          (handed) => Predicate.hasProperty(handed, "args") && handed.args === args,
        ),
        "the very value the process was started with",
      ).toBe(true);

      const bare = initRecord();

      yield* execute(withInit(busyInit(draw), bare), afterInit(draw));

      expect(bare.given, "a program with no args hands its init no args key").toStrictEqual([{}]);
    }).pipe(Effect.provide(Journal.layerMemory)),
  check(100),
);

// I6. Plant: take an interrupted init as done and read the input, and the no-step line is red.
it.effect(
  "I6 scenario: a hard stop during init: an init that writes and then waits is interrupted: the run's exit is interrupt-only, no step runs, nothing is shown or saved past the empty Model, the reporter hears nothing, and init's own onInterrupt ran",
  () =>
    // scenario: the stop must land while init waits, and one timing case covers it: one waiting init, one message queued.
    Effect.scoped(
      Effect.gen(function* () {
        const hold = yield* holding;
        const record = initRecord();
        const reads: Array<Array<number>> = [];
        const world = recording();
        const ear = hearing();
        const init = Go.make({
          id: 0,
          ops: [
            { target: "plain", kind: "set", value: 7 },
            { target: "text", kind: "update", value: 8 },
          ],
          ending: "wait",
        });
        const queued = Go.make({
          id: 1,
          ops: [{ target: "plain", kind: "read", value: 0 }],
          ending: "ok",
        });
        const shown: Array<unknown> = [];

        const fiber = yield* withInit(
          init,
          record,
          "generator",
          hold,
        )(reads)(Stream.make(queued)).pipe(
          Stream.tap((output) =>
            Effect.sync(() => {
              shown.push(output);
            }),
          ),
          Stream.runDrain,
          Effect.provide(world.layer.pipe(Layer.provideMerge(ear.layer))),
          Effect.forkScoped,
        );

        yield* Deferred.await(hold.entered);
        yield* Fiber.interrupt(fiber);

        const exit = yield* Fiber.await(fiber);

        expect(hold.cut, "init's own onInterrupt ran").toEqual([0]);
        expect(
          Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause),
          "the run's exit is interrupt-only",
        ).toBe(true);
        expect(record.began, "init ran once").toEqual([0]);
        expect(reads, "no step runs").toEqual([]);
        expect(shown, "nothing is shown").toEqual([]);
        expect(changes(world.places[0] ?? []), "nothing is saved past the empty Model").toEqual([]);
        expect(ear.heard, "the reporter hears nothing").toEqual([]);
      }),
    ),
);

const calls = ["program.read", "program.set", "program.update"] as const;

const count = (messages: ReadonlyArray<Go>, kind: "read" | "set" | "update") =>
  messages.reduce(
    (total, message) => total + message.ops.filter((operation) => operation.kind === kind).length,
    0,
  );

// IS1. Plant: name the span `init`, and the init lines are red; run the body outside the span, and the state-call parent line is red; send the init Cmd
// for every program, and the no-init line is red.
it.effect.prop(
  "IS1 property: init's span: a program with init makes one program.init span per process, its parent program.run, ended before the first program.step starts, holding each of init's state calls, naming the program and holding no value; a failed init's span ends failed; a program with no init makes none",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const messages = afterInit(draw);

      for (const [label, init] of [
        ["an init that writes and ends well", busyInit(draw)],
        ["an init that writes nothing", quietInit()],
        ["an init that fails typed", busyInit(draw, "fail")],
      ] as const) {
        const made = timeline();

        yield* execute(withInit(init, initRecord()), messages).pipe(Effect.withTracer(made.tracer));

        const spans = made.spans();
        const run = spans.find((span) => span.name === "program.run");
        const inits = spans.filter((span) => span.name === "program.init");
        const steps = spans.filter((span) => span.name === "program.step");
        const [span] = inits;

        expect(inits.length, `${label}: one init span`).toBe(1);
        expect(span?.parent, `${label}: its parent is the run span`).toBe(run?.spanId);
        expect(
          [...(span?.attributes.entries() ?? [])],
          `${label}: it names the program and holds no value`,
        ).toEqual([["kalfa.program.name", "steps"]]);
        expect(
          calls.map(
            (name) =>
              spans.filter((found) => found.name === name && found.parent === span?.spanId).length,
          ),
          `${label}: each of init's state calls is in its span`,
        ).toEqual([count([init], "read"), count([init], "set"), count([init], "update")]);

        if (init.ending === "ok") {
          const [step] = steps;

          expect(
            span?.exit !== undefined && Exit.isSuccess(span.exit),
            `${label}: it ends well`,
          ).toBe(true);
          expect(
            made.at("end", span?.spanId ?? "") < made.at("start", step?.spanId ?? ""),
            `${label}: it ends before the first step starts`,
          ).toBe(true);
          expect(
            made.at("end", span?.spanId ?? ""),
            `${label}: and it ends`,
          ).toBeGreaterThanOrEqual(0);
        } else {
          expect(
            span?.exit !== undefined && Exit.isFailure(span.exit),
            `${label}: it ends failed`,
          ).toBe(true);
          expect(steps, `${label}: and no step starts`).toEqual([]);
        }
      }

      // (p) a program with no init
      const bare = timeline();

      yield* execute((reads) => stepsProgram(reads)(), messages).pipe(
        Effect.withTracer(bare.tracer),
      );

      expect(
        bare.spans().filter((span) => span.name === "program.init"),
        "a program with no init makes no init span",
      ).toEqual([]);
      expect(
        bare.spans().filter((span) => span.name === "program.step").length,
        "and its steps run as before",
      ).toBe(messages.length);
    }),
  check(100),
);
