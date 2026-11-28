// S1: the spans a run makes, named `program.<call>` with Effect's own calls, to the tracer the app provides. They run in memory on every pull request.
// The tracer is in memory (`tracing` in the test support) and every drawn run applies every class the plan names.
import { expect, it } from "@effect/vitest";
import { Effect, Predicate } from "effect";
import {
  draws,
  effectProgram,
  endings,
  endingWith,
  execute,
  type Go,
  okSteps,
  SEED,
  stepsProgram,
  tracing,
} from "./Program.test-support.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

const count = (messages: ReadonlyArray<Go>, kind: "read" | "set" | "update") =>
  messages.reduce((count, message) => count + message.ops.filter((op) => op.kind === kind).length, 0);

// S1. Plant: name the step span `step`, and the step lines are red; put the written value in an attribute, and the no-value line is red; start the run
// span after the boot, and the parent line is red; call the step's body outside its span, and a step that throws before it gives its Effect has no span.
it.effect.prop(
  "S1 property: one run span per process, one step span per message, one that throws before it gives its Effect included, with the run span as its parent, one outputs span per step that ended well, and one read, set or update span per state call, each in the span it ran in, naming the program and the state and holding no value and no message",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const ok = okSteps(draw);
      const messages = [...ok, ...endingWith(draw, endings(draw).fail, "fail", ok.length)];
      const made = tracing();

      yield* execute((reads) => stepsProgram(reads)(), messages).pipe(Effect.withTracer(made.tracer));

      const spans = made.spans().filter((span) => span.name.startsWith("program."));
      const named = (name: string) => spans.filter((span) => span.name === name);
      const [run] = named("program.run");
      const ran = messages.slice(0, ok.length + 1);

      expect(named("program.run").length, "one run span for the one process").toBe(1);
      expect(run?.attributes.get("kalfa.program.name"), "it names the program").toBe("steps");

      const steps = named("program.step");

      expect(steps.length, "one step span for each message that began, the failed one included").toBe(ran.length);
      expect(
        steps.every((span) => span.parent === run?.spanId),
        "each step's parent is the run span",
      ).toBe(true);

      const outputs = named("program.outputs");

      expect(outputs.length, "one outputs span for each step that ended well").toBe(ok.length);
      expect(
        outputs.every((span) => span.parent === run?.spanId),
        "each outputs span's parent is the run span",
      ).toBe(true);

      const calls = ["program.read", "program.set", "program.update"] as const;

      const within = (parent: string, name: string) =>
        spans.filter((span) => span.name === name && span.parent === parent);

      for (const [index, step] of steps.entries()) {
        const message = ran[index];

        expect(
          calls.map((name) => within(step.spanId, name).length),
          `step ${index}: one span for each of its own state calls`,
        ).toEqual([
          count(message ? [message] : [], "read"),
          count(message ? [message] : [], "set"),
          count(message ? [message] : [], "update"),
        ]);
      }

      for (const output of outputs) {
        expect(
          calls.map((name) => within(output.spanId, name).length),
          "an outputs run reads each of the three states once and writes none",
        ).toEqual([3, 0, 0]);
      }

      const everyCall = spans.filter((span) => calls.some((name) => name === span.name));

      expect(everyCall.length, "no state call is outside a step or an outputs run").toBe(
        count(ran, "read") + count(ran, "set") + count(ran, "update") + 3 * outputs.length,
      );

      const words = new Set(["steps", "plain", "text", "whole"]);

      for (const span of spans) {
        expect(
          [...span.attributes.keys()].toSorted(),
          `${span.name}: only the program's name, and the state's when it is a state call`,
        ).toEqual(
          calls.some((name) => name === span.name)
            ? ["kalfa.program.name", "kalfa.program.state"]
            : ["kalfa.program.name"],
        );
        expect(
          [...span.attributes.values()].every((value) => Predicate.isString(value) && words.has(value)),
          `${span.name}: no value and no message in an attribute`,
        ).toBe(true);
      }

      // A step of the Effect form that throws before it gives its Effect has begun too, so it has its span, in the run span.
      const thrown = [...ok, ...endingWith(draw, endings(draw).die, "throw", ok.length)];
      const kept = tracing();

      yield* execute((reads) => effectProgram(reads)(), thrown).pipe(Effect.withTracer(kept.tracer));

      const keptSpans = kept.spans().filter((span) => span.name.startsWith("program."));
      const keptRun = keptSpans.find((span) => span.name === "program.run");
      const keptSteps = keptSpans.filter((span) => span.name === "program.step");

      expect(
        keptSteps.length,
        "one step span for each message that began, the one that threw before its Effect included",
      ).toBe(ok.length + 1);
      expect(
        keptSteps.every((span) => span.parent === keptRun?.spanId),
        "each one's parent is the run span",
      ).toBe(true);
    }),
  check(100),
);
