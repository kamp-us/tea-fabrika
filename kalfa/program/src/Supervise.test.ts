// S1 to S9: a supervised process. A defect restarts it on its own place by its restart Schedule, the step that died runs again first, and when the
// Schedule ends the stream fails with that defect's Cause. A typed error, the input's own failure and a hard stop never restart anything. Each
// restart and each stop is a record, and each restart is a span. They run in memory on every pull request, on the memory journal, the memory
// records and Effect's TestClock.
import { expect, it } from "@effect/vitest";
import {
  Cause,
  DateTime,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Schedule,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { Journal, Process, Program } from "./index.ts";
import { tracing } from "./laws/support.test-support.ts";
import {
  ALWAYS,
  Add,
  Args,
  classOf,
  deathsOf,
  defectsOf,
  delayed,
  delivered,
  draws,
  drive,
  flaky,
  healthy,
  hearing,
  inputOf,
  into,
  layers,
  makeWorld,
  model,
  Oops,
  runOf,
  runsOf,
  SEED,
  scheduleOf,
  shape,
  spreadRun,
  spreads,
  supervisedRun,
  watching,
  waitOf,
  type Draw,
  type Run,
  type World,
} from "./Supervise.test-support.ts";
import { Entry } from "./Supervisor.ts";
import { SupervisorMemory } from "./SupervisorMemory.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

/** Every body count the model gives, against the world's, for one process. */
const runsMatch = (world: World, run: Run, budget: number) => {
  const want = model(run, budget);

  for (const [site, count] of want.runs) {
    expect(runsOf(world, run.args.key, site), `${site} ran as often as the model says`).toBe(count);
  }
};

/** The records, without the program, the wait and the time, as the model says them. */
const said = (records: ReadonlyArray<Entry>) =>
  records.map((record) =>
    record._tag === "taken_over"
      ? { _tag: record._tag, restarts: -1, class: "" }
      : { _tag: record._tag, restarts: record.restarts, class: record.reason.class },
  );

// S1. Plant: wrap the run in a retry that runs the input again, and (b) is red, `1` twice; open a new place per life, and the states line is red; pull
// the input with no rechunk, and (b) is red, messages lost; run init on every life, and the init line is red.
it.effect.prop(
  "S1 property: a restart recovers: for a step k that dies on its first d runs, d at most m, under recurs(m), however the input is chunked and wherever the defect strikes, the outputs are the run's with no defect but for outputs that died, each message's step is confirmed once and none is lost, the states go on from the last confirmed step, and init runs once unless init itself died",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const times = Math.min(draw.extra, draw.m);
      const run = runOf(draw, draw.where, times);
      const world = yield* makeWorld;
      const want = model(run, draw.m);
      // Half the runs hand each message in with `deliver` and an id of its own; the rest get an id made when the message arrives.
      const handed = draw.start % 2 === 0;
      const seen = yield* supervisedRun(
        world,
        run,
        Schedule.recurs(draw.m),
        handed
          ? inputOf(delivered(run.messages), draw.chunking, draw.sizes)
          : inputOf(run.messages, draw.chunking, draw.sizes),
      );

      expect(shape(seen.exit), "the stream ends well").toEqual({ _tag: "success" });
      expect(seen.outputs, "the outputs are what the model says").toEqual(want.outputs);

      if (draw.where !== "outputs") {
        expect(seen.outputs, "the same as a run with no defect").toEqual(healthy(run));
      }

      expect(runsOf(world, "p", "init"), "init runs once, unless init itself died").toBe(
        1 + (draw.where === "init" ? times : 0),
      );

      for (const message of run.messages) {
        const died = message.fault === undefined ? 0 : times;

        expect(
          runsOf(world, "p", `step/${message.id}`),
          `step ${message.id} confirmed once, and run again only for its own defects`,
        ).toBe(1 + died);
      }

      expect(said(seen.records), "one restart for each defect, numbered in order").toEqual(
        want.records,
      );

      for (const message of run.messages) {
        const ids = world.ids.get(`p/step/${message.id}`) ?? [];

        expect(
          new Set(ids).size,
          `step ${message.id}: every run of it reads one delivery id, across restarts`,
        ).toBeLessThanOrEqual(1);

        if (handed && ids.length > 0) {
          expect(ids[0], `step ${message.id}: the id it was handed in with`).toBe(
            `d-${message.id}`,
          );
        }
      }
    }).pipe(Effect.provide(layers)),
  check(200),
);

// S2. Plant: fail with `new Error("restarts ran out")`, and the same-object line is red; keep the first life's Cause, and it is red where the drawn
// defects differ per life; after the Schedule ends, start again with a fresh Schedule after a sleep, and the run never ends.
it.effect.prop(
  "S2 property: the Schedule ends: for a step k that dies on more runs than recurs(m) allows, the records are m restarts then one stop, the stream fails with the last life's Cause, its defect the same object and no typed error beside it, and a day later no body has run again and no record was added",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const times = draw.m + 1 + (draw.extra % 2) * (ALWAYS - draw.m - 1);
      const run = runOf(draw, draw.where, times);
      const world = yield* makeWorld;
      const want = model(run, draw.m);
      const seen = yield* supervisedRun(world, run, Schedule.recurs(draw.m));

      expect(want.ranOut, "the model runs out").toBe(true);
      expect(said(seen.records), "m restarts, then one stop").toEqual(want.records);
      expect(seen.records.map((record) => record._tag)).toEqual([
        ...Array.from({ length: draw.m }, () => "restart"),
        "stop",
      ]);
      expect(seen.outputs, "the outputs before the defect").toEqual(want.outputs);

      if (!Exit.isFailure(seen.exit)) {
        throw new Error("the stream ended well");
      }

      expect(Cause.hasFails(seen.exit.cause), "no typed error").toBe(false);

      const defects = defectsOf(seen.exit.cause);
      const last = deathsOf(world, "p").at(-1);

      expect(defects.length, "one defect").toBe(1);

      if (last !== undefined && Option.isSome(last.defect)) {
        expect(defects[0] === last.defect.value, "the last life's defect, the same object").toBe(
          true,
        );
      }

      const runs = new Map(world.runs);
      const records = seen.records.length;

      yield* TestClock.adjust("1 day");

      expect(new Map(world.runs), "no body ran again").toEqual(runs);
      expect((yield* Effect.flatMap(SupervisorMemory, (memory) => memory.records)).length).toBe(
        records,
      );
    }).pipe(Effect.provide(layers)),
  check(200),
);

// S3. Plant: make the Schedule's step once in `supervise`, per program, and the crash-looping process runs out early, or the other one does. Two raw
// runs of one program under one memory journal are one process (2142), so the crash-looping one runs under a journal of its own, as a second process
// name gets a log of its own; the records stay one set.
it.effect.prop(
  "S3 property: one process's restarts are its own: two processes of one program, each with its own journal, and one of another, under one set of records, one of them dying on every run: the others show and record what they would alone, and the crash-looping one runs out after exactly m restarts, counted alone",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const m = 1 + (draw.m % 3);
      const times = 1 + (draw.extra % m);
      const restart = Schedule.recurs(m);
      const world = yield* makeWorld;
      const recovering = runOf(draw, "step", times, "a");
      const looping = runOf(draw, "step", ALWAYS, "b");
      const other = runOf({ ...draw, k: draw.k + 1 }, "step", times, "c");
      const same = Program.supervise(flaky(world), { restart });
      const another = Program.supervise(flaky(world, "other"), { restart });
      const outputs = { a: [] as Array<unknown>, b: [] as Array<unknown>, c: [] as Array<unknown> };

      const [a, b, c] = yield* drive(
        Effect.all(
          [
            Effect.exit(
              into(Stream.fromIterable(recovering.messages).pipe(same(recovering.args)), outputs.a),
            ),
            Effect.exit(
              into(Stream.fromIterable(looping.messages).pipe(same(looping.args)), outputs.b),
            ).pipe(Effect.provide(Layer.fresh(Journal.layerMemory))),
            Effect.exit(
              into(Stream.fromIterable(other.messages).pipe(another(other.args)), outputs.c),
            ),
          ],
          { concurrency: "unbounded" },
        ),
      );
      const records = yield* Effect.flatMap(SupervisorMemory, (memory) => memory.records);

      expect(
        [a, b, c].map((exit) => exit._tag),
        "the two that recover end well, the looping one fails",
      ).toEqual(["Success", "Failure", "Success"]);
      expect(outputs.a).toEqual(model(recovering, m).outputs);
      expect(outputs.b).toEqual(model(looping, m).outputs);
      expect(outputs.c).toEqual(model(other, m).outputs);
      runsMatch(world, recovering, m);
      runsMatch(world, looping, m);
      runsMatch(world, other, m);

      const byName = (name: string) => said(records.filter((record) => record.program === name));
      const order = (list: ReadonlyArray<{ _tag: string; restarts: number }>) =>
        list.map((record) => `${record._tag}/${record.restarts}`).toSorted();

      expect(byName("other"), "the other program's records are its own").toEqual(
        model(other, m).records,
      );
      expect(
        order(byName("flaky")),
        "the one program's records are its two processes' own",
      ).toEqual(order([...model(recovering, m).records, ...model(looping, m).records]));
    }).pipe(Effect.provide(layers)),
  check(100),
);

/** The cases of (f), each a way a run fails that is not a defect of the process. */
const NEVER = ["stepTyped", "initTyped", "inputTyped", "inputDefect", "hardStop"] as const;

/** A run, its input, and how the law stops it, for one case of (f). */
const neverCase = (draw: Draw, kind: (typeof NEVER)[number]) => {
  const base = runOf(draw, "step", 0);
  const k = draw.k % draw.adds.length;
  const defect = new Error(draw.text);

  switch (kind) {
    case "stepTyped":
      return {
        run: {
          ...base,
          messages: base.messages.map((message) =>
            message.id === k ? Add.make({ ...message, typed: true }) : message,
          ),
        },
        input: undefined,
      };
    case "initTyped":
      return {
        run: { ...base, args: Args.make({ ...base.args, initTyped: true }) },
        input: undefined,
      };
    case "inputTyped":
      return {
        run: base,
        input: Stream.fromIterable(base.messages).pipe(Stream.concat(Stream.fail(new Oops()))),
      };
    case "inputDefect":
      return {
        run: base,
        input: Stream.fromIterable(base.messages).pipe(Stream.concat(Stream.die(defect))),
      };
    case "hardStop":
      return {
        run: {
          ...base,
          messages: base.messages.map((message) =>
            message.id === k ? Add.make({ ...message, wait: true }) : message,
          ),
        },
        input: undefined,
      };
  }
};

/** One run of a program, supervised or not, to its end, or stopped from outside once a step waits. */
const runFor = (
  world: World,
  run: Run,
  input: Stream.Stream<Add, unknown>,
  supervised: boolean,
  stop: boolean,
) =>
  Effect.gen(function* () {
    const outputs: Array<unknown> = [];
    const heard: Array<Cause.Cause<unknown>> = [];
    const program = flaky(world);
    const started = supervised
      ? input.pipe(Program.supervise(program, { restart: Schedule.recurs(3) })(run.args))
      : input.pipe(program(run.args));
    const fiber = yield* Effect.forkChild(hearing(into(started, outputs), heard));

    if (stop) {
      yield* Deferred.await(world.entered);
      yield* Fiber.interrupt(fiber);
    }

    const exit = yield* Fiber.await(fiber);
    const records = yield* Effect.flatMap(SupervisorMemory, (memory) => memory.records);

    return { outputs, exit, heard: heard.map((cause) => cause.reasons.length), records };
  }).pipe(Effect.provide(layers));

// S4. Plant: restart on any failed Cause (`Cause.isFailure`), and the typed lines are red; restart on the input's defect, and that line is red; record a
// stop on a hard stop during the wait, and the last line is red.
it.effect.prop(
  "S4 property: a typed error never restarts: a step's typed error, an init's typed error, the input's typed error, the input's defect and a hard stop each give the same outputs, exit and reporter calls as the same program unsupervised, and no record; a hard stop during the Schedule's wait ends the process with no record",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      for (const kind of NEVER) {
        const made = neverCase(draw, kind);
        const input = made.input ?? Stream.fromIterable(made.run.messages);
        const stop = kind === "hardStop";
        const alone = yield* runFor(yield* makeWorld, made.run, input, false, stop);
        const kept = yield* runFor(yield* makeWorld, made.run, input, true, stop);

        expect(kept.outputs, `${kind}: the same outputs`).toEqual(alone.outputs);
        expect(shape(kept.exit), `${kind}: the same exit`).toEqual(shape(alone.exit));
        expect(kept.heard, `${kind}: the same reporter calls`).toEqual(alone.heard);
        expect(kept.records, `${kind}: no record`).toEqual([]);
      }

      // A hard stop while the Schedule waits: the step dies once, the Schedule waits an hour, and the process is stopped before it is up.
      const world = yield* makeWorld;
      const run = runOf(draw, "step", 1);
      const restart = Schedule.max([Schedule.spaced("1 hour"), Schedule.recurs(3)]);
      const fiber = yield* Effect.forkChild(
        into(
          Stream.fromIterable(run.messages).pipe(
            Program.supervise(flaky(world), { restart })(run.args),
          ),
          [],
        ),
      );

      while (deathsOf(world, "p").length === 0) {
        yield* Effect.yieldNow;
      }

      for (let turn = 0; turn < 20; turn += 1) {
        yield* Effect.yieldNow;
      }

      yield* Fiber.interrupt(fiber);

      const exit = yield* Fiber.await(fiber);
      const records = yield* Effect.flatMap(SupervisorMemory, (memory) => memory.records);

      expect(
        Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause),
        "the stop ends it as a stop",
      ).toBe(true);
      expect(records, "and the policy recorded nothing").toEqual([]);
      expect(runsOf(world, "p", `step/${draw.k % draw.adds.length}`), "no new life began").toBe(1);
    }).pipe(Effect.provide(layers)),
  check(100),
);

// S5. Plant: end the stream well after the stop record, and the handler is never called; swap the defect for a typed `Stopped` error, and the handler
// gets no defect.
it.effect.prop(
  "S5 property: the level above sees it: when the Schedule ends, a catchCause around the supervised stream is handed a Cause with a defect, the same object as the last life's, and the run's exit is a failure with it",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const run = runOf(draw, draw.where, ALWAYS);
      const world = yield* makeWorld;
      const handed: Array<Cause.Cause<unknown>> = [];
      const supervised = Program.supervise(flaky(world), { restart: Schedule.recurs(draw.m) });

      const caught = yield* drive(
        Stream.fromIterable(run.messages).pipe(
          supervised(run.args),
          Stream.catchCause((cause) => {
            handed.push(cause);

            return Stream.empty;
          }),
          Stream.runDrain,
          Effect.exit,
        ),
      );

      expect(Exit.isSuccess(caught), "the handler took it").toBe(true);
      expect(handed.length, "the handler was called once").toBe(1);

      const [cause] = handed;
      const last = deathsOf(world, "p").at(-1);

      expect(cause !== undefined && Cause.hasDies(cause), "it holds a defect").toBe(true);

      if (cause !== undefined && last !== undefined && Option.isSome(last.defect)) {
        expect(defectsOf(cause)[0] === last.defect.value, "the last life's defect").toBe(true);
      }

      const again = yield* makeWorld;
      const exit = yield* drive(
        Stream.fromIterable(run.messages).pipe(
          Program.supervise(flaky(again), { restart: Schedule.recurs(draw.m) })(run.args),
          Stream.runDrain,
          Effect.exit,
        ),
      );
      const lastAgain = deathsOf(again, "p").at(-1);

      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause), "the run fails with a defect").toBe(
        true,
      );

      if (Exit.isFailure(exit) && lastAgain !== undefined && Option.isSome(lastAgain.defect)) {
        expect(defectsOf(exit.cause)[0] === lastAgain.defect.value, "the last life's defect").toBe(
          true,
        );
      }
    }).pipe(Effect.provide(layers)),
  check(100),
);

/** A record's JSON form, as a ledger would keep it. */
const jsonOf = (record: Entry): string =>
  JSON.stringify(Schema.encodeSync(Schema.toCodecJson(Entry))(record));

// S6. Plant: put `String(defect)` in `class`, and (i) is red; record `wait` as the attempt, and (g) is red; read `at` after the wait, and (g) is red.
it.effect.prop(
  "S6 property: the records: each restart record names the program, its number since the last reset, the Schedule's delay and the time the life stopped, each stop the restarts before it; each reason is a defect named by its class, never its message; and every record decodes with Entry",
  { run: delayed },
  ({ run: { draw, delay } }) =>
    Effect.gen(function* () {
      const times = (draw.extra + draw.k) % (draw.m + 3);
      const run = runOf(draw, "step", times);
      const world = yield* makeWorld;
      const want = model(run, draw.m);
      const seen = yield* supervisedRun(world, run, scheduleOf(delay, draw.m));
      const deaths = deathsOf(world, "p");

      expect(said(seen.records), "the records the model says").toEqual(want.records);

      for (const [index, record] of seen.records.entries()) {
        const death = deaths[index];

        expect(record.program).toBe("flaky");
        expect("reason" in record ? record.reason : undefined).toEqual({
          _tag: "defect",
          class: classOf(draw.thrown),
        });
        expect(
          DateTime.toEpochMillis(record.at),
          `record ${index}: the time the life stopped`,
        ).toBe(death?.at);

        if (record._tag === "restart") {
          expect(record.wait, `record ${index}: the Schedule's delay`).toBe(
            waitOf(delay, record.restarts),
          );
        }

        const json = jsonOf(record);

        expect(json.includes(draw.text), "no message in the record").toBe(false);
        expect(json.includes(String(draw.code)), "no thrown number in the record").toBe(false);
        expect(
          Schema.decodeUnknownSync(Schema.toCodecJson(Entry))(JSON.parse(json)),
          "it decodes with Entry",
        ).toEqual(record);
      }
    }).pipe(Effect.provide(layers)),
  check(200),
);

// S7. Plant: link to the life's run span, and the link line is red; link to the life's first step, and it is red where k > 0; make no span, and the
// count line is red.
it.effect.prop(
  "S7 property: the restart span: each restart makes one program.restart span, naming the program, the restart's number and the defect's class, linked to the span of the last body that started in the life before, a step or the init, holding no message and no state value; and each life has its own run span",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const times = (draw.extra + draw.k) % (draw.m + 3);
      const run = runOf(draw, draw.where, times);
      const world = yield* makeWorld;
      const made = tracing();
      const seen = yield* supervisedRun(world, run, Schedule.recurs(draw.m)).pipe(
        Effect.withTracer(made.tracer),
      );
      const spans = made.spans();
      const restarts = spans.filter((span) => span.name === "program.restart");
      const records = seen.records.filter((record) => record._tag === "restart");
      const named =
        draw.where === "interrupt"
          ? "Error"
          : draw.where === "encode"
            ? "SchemaError"
            : classOf(draw.thrown);

      const owed = model(run, draw.m).records.filter((record) => record._tag === "restart").length;

      expect(records.length, "every restart the model says happened").toBe(owed);
      expect(restarts.length, "one span for each restart, none for the stop").toBe(owed);
      expect(
        spans.filter((span) => span.name === "program.run").length,
        "one run span for each life",
      ).toBe(owed + 1);

      for (const [index, span] of restarts.entries()) {
        const at = spans.indexOf(span);
        const body = spans
          .slice(0, at)
          .findLast((found) => found.name === "program.step" || found.name === "program.init");

        expect(span.links, `restart ${index + 1}: linked to the last body before it`).toEqual(
          body === undefined ? [] : [body.spanId],
        );
        expect(body?.name, "a step, or the init when the init died").toBe(
          draw.where === "init" ? "program.init" : "program.step",
        );
        expect(Object.fromEntries(span.attributes), `restart ${index + 1}: its attributes`).toEqual(
          {
            "kalfa.program.name": "flaky",
            "kalfa.program.restarts": records[index]?.restarts,
            "kalfa.program.defect": named,
          },
        );
      }
    }).pipe(Effect.provide(layers)),
  check(100),
);

// S8. Plant: drive the Schedule with `Schedule.toStep` and no sleep, and the next life starts at the time the last one stopped.
it.effect.prop(
  "S8 property: the wait: the next life's first body starts no sooner than the Schedule's delay after the life before stopped, and starts once the TestClock passes it",
  { run: delayed },
  ({ run: { draw, delay } }) =>
    Effect.gen(function* () {
      const times = 1 + draw.extra;
      const run = runOf(draw, "step", times);
      const world = yield* makeWorld;
      const seen = yield* supervisedRun(world, run, scheduleOf(delay, draw.m));
      const restarts = seen.records.filter((record) => record._tag === "restart");
      const deaths = world.events.flatMap((event, at) => (event._tag === "death" ? [at] : []));

      for (const [index, record] of restarts.entries()) {
        const death = deaths[index] ?? -1;
        const stopped = world.events[death];
        const next = world.events.slice(death + 1).find((event) => event._tag === "start");

        expect(next, `restart ${index + 1}: a new life began`).toBeDefined();
        expect(
          (next?.at ?? 0) >= (stopped?.at ?? 0) + record.wait,
          `restart ${index + 1}: no sooner than ${record.wait} ms after the stop`,
        ).toBe(true);
      }

      expect(restarts.length, "every restart the Schedule allowed happened").toBe(
        Math.min(times, draw.m),
      );
    }).pipe(Effect.provide(layers)),
  check(100),
);

// S9. Plant: never reset, and (h) is red, it runs out; reset when a body ends well, and (d) is red, the encode case never runs out.
it.effect.prop(
  "S9 property: the reset: a process whose defects never come more than m in a row with a step confirmed between them never runs out and shows what a run with no defect shows; one whose step dies on every run, in its body or at the save of its writes, still runs out after exactly m restarts",
  { spread: spreads },
  ({ spread }) =>
    Effect.gen(function* () {
      const run = spreadRun(spread);
      const world = yield* makeWorld;
      const seen = yield* supervisedRun(world, run, Schedule.recurs(spread.m));

      expect(shape(seen.exit), "(h) never runs out").toEqual({ _tag: "success" });
      expect(seen.outputs, "(h) and shows what a run with no defect shows").toEqual(healthy(run));
      expect(said(seen.records), "(h) the records count again after each confirmed step").toEqual(
        model(run, spread.m).records,
      );

      const looping = runOf(spread.draw, spread.where, ALWAYS);
      const again = yield* makeWorld;
      const ended = yield* Effect.provide(
        supervisedRun(again, looping, Schedule.recurs(spread.m)),
        layers,
      );
      const k = spread.draw.k % spread.draw.adds.length;

      expect(Exit.isFailure(ended.exit), "(d) runs out").toBe(true);
      expect(said(ended.records).map((record) => record._tag)).toEqual([
        ...Array.from({ length: spread.m }, () => "restart"),
        "stop",
      ]);
      expect(runsOf(again, "p", `step/${k}`), "(d) after exactly m restarts").toBe(spread.m + 1);
    }).pipe(Effect.provide(layers)),
  check(100),
);

// S10. Plant: hand the Schedule `Cause.empty`, and the defect line is red; hand it the first life's Cause, and it is red where two lives died.
it.effect.prop(
  "S10 property: what the Schedule is handed: each time a life dies on a defect, the restart policy is handed that life's whole Cause, holding that life's own defect, and when it runs out the Cause it was last handed holds what the stream fails with",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const times = (draw.extra + draw.k) % (draw.m + 3);
      const run = runOf(draw, "step", times);
      const world = yield* makeWorld;
      const policy = watching(draw.m);
      const seen = yield* supervisedRun(world, run, policy.schedule);
      const deaths = deathsOf(world, "p");

      expect(policy.inputs.length, "one input for each life that died").toBe(deaths.length);

      for (const [index, input] of policy.inputs.entries()) {
        const death = deaths[index];

        expect(
          death !== undefined &&
            Option.isSome(death.defect) &&
            defectsOf(input)[0] === death.defect.value,
          `life ${index + 1}: the Schedule is handed that life's own defect`,
        ).toBe(true);
      }

      const last = policy.inputs.at(-1);

      if (Exit.isFailure(seen.exit) && last !== undefined) {
        const failed = seen.exit.cause;

        expect(
          last.reasons.map((reason) => reason._tag),
          "the last Cause it was handed has the stream's reasons",
        ).toEqual(failed.reasons.map((reason) => reason._tag));
        expect(
          defectsOf(last).every((defect, index) => defect === defectsOf(failed)[index]),
          "and the same defects",
        ).toBe(true);
      }
    }).pipe(Effect.provide(layers)),
  check(200),
);

// V1. Plant: mint one pid for the process and reuse it for every life, and the distinct line is red; write another name as the process, and the
// process line is red; write the program's name where the process name goes for a child, and R4 in Process.test.ts is red.
it.effect.prop(
  "V1 property: the Supervisor's records carry the process name and the pid of the life that died: for a step k that dies more often than recurs(m) allows, each of the m restarts and the stop names the process, a raw run's being its program's name, and a pid, and the m + 1 pids differ, one per life",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const run = runOf(draw, draw.where, ALWAYS);
      const world = yield* makeWorld;
      const seen = yield* supervisedRun(world, run, Schedule.recurs(draw.m));

      expect(seen.records.length, "m restarts, then one stop").toBe(draw.m + 1);
      expect(
        seen.records.map((record) => record.process),
        "a raw run's process is its program",
      ).toEqual(seen.records.map(() => "flaky"));
      expect(
        seen.records.every((record) => Schema.is(Process.Pid)(record.pid)),
        "each record holds a pid",
      ).toBe(true);
      expect(new Set(seen.records.map((record) => record.pid)).size, "one pid per life").toBe(
        draw.m + 1,
      );
    }).pipe(Effect.provide(layers)),
  check(100),
);
