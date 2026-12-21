// S1 to S5 and S11: the spans a run makes, named `program.<call>` with Effect's own calls, to the tracer the app provides. They run in memory on every pull request.
// The tracer is in memory (`tracing` in the law support) and every drawn run applies every class the plan names.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Predicate, Result, Schema } from "effect";

import { Process, Program } from "./index.ts";
import { pick, tracing } from "./laws/support.test-support.ts";
import { LinkTo, SEED as LINKS_SEED, Signal, startNode, UnlinkFrom } from "./Links.test-support.ts";
import { monitorRun, monitorRuns, Unwatch, Watch, watcher } from "./Monitor.test-support.ts";
import {
  boss,
  callRun,
  callRuns,
  End,
  Look,
  makeLab,
  nameOf,
  notesOf,
  SEED as PROCESS_SEED,
  Spawn,
  send,
  servicesOf,
  until,
} from "./Process.test-support.ts";
import {
  beforeEnd,
  draws,
  effectProgram,
  endings,
  endingWith,
  execute,
  type Go,
  okSteps,
  reasons,
  SEED,
  stepsProgram,
  typedSteps,
} from "./Program.test-support.ts";
import {
  listener,
  optionsOf,
  Ping,
  Relay,
  relay,
  SEED as SEND_SEED,
  sendRuns,
  TARGETS,
} from "./Send.test-support.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

const count = (messages: ReadonlyArray<Go>, kind: "read" | "set" | "update") =>
  messages.reduce(
    (count, message) => count + message.ops.filter((op) => op.kind === kind).length,
    0,
  );

// S1. Plant: name the step span `step`, and the step lines are red; put the written value in an attribute, and the no-value line is red; leave the
// delivery id off the step span, and the attribute line is red; start the run span after the boot, and the parent line is red; call the step's body
// outside its span, and a step that throws before it gives its Effect has no span.
it.effect.prop(
  "S1 property: one run span per process, one step span per message, one that throws before it gives its Effect included, with the run span as its parent, one outputs span per step that ended well, and one read, set or update span per state call, each in the span it ran in, naming the program and the state, a step's its delivery id too, and holding no value and no message",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const ok = okSteps(draw);
      const messages = [...ok, ...endingWith(draw, endings(draw).fail, "fail", ok.length)];
      const made = tracing();

      yield* execute((reads) => stepsProgram(reads)(), messages).pipe(
        Effect.withTracer(made.tracer),
      );

      const spans = made.spans().filter((span) => span.name.startsWith("program."));
      const named = (name: string) => spans.filter((span) => span.name === name);
      const [run] = named("program.run");
      // A typed failure keeps the process going, so every message began, the one after the failed one too.
      const ran = messages;

      expect(named("program.run").length, "one run span for the one process").toBe(1);
      expect(run?.attributes.get("kalfa.program.name"), "it names the program").toBe("steps");

      const steps = named("program.step");

      expect(
        steps.length,
        "one step span for each message that began, the failed one included",
      ).toBe(ran.length);
      expect(
        steps.every((span) => span.parent === run?.spanId),
        "each step's parent is the run span",
      ).toBe(true);

      const outputs = named("program.outputs");

      expect(outputs.length, "one outputs span for each step that ended well").toBe(ok.length + 1);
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
          `${span.name}: only the program's name, the state's when it is a state call, and the delivery id when it is a step`,
        ).toEqual(
          calls.some((name) => name === span.name)
            ? ["kalfa.program.name", "kalfa.program.state"]
            : span.name === "program.step"
              ? ["kalfa.program.delivery", "kalfa.program.name"]
              : ["kalfa.program.name"],
        );
        expect(
          [...span.attributes.entries()].every(([key, value]) =>
            key === "kalfa.program.delivery"
              ? Schema.is(Program.DeliveryId)(value)
              : Predicate.isString(value) && words.has(value),
          ),
          `${span.name}: no value and no message in an attribute`,
        ).toBe(true);
      }

      // A step of the Effect form that throws before it gives its Effect has begun too, so it has its span, in the run span.
      const thrown = [...ok, ...endingWith(draw, endings(draw).die, "throw", ok.length)];
      const kept = tracing();

      yield* execute((reads) => effectProgram(reads)(), thrown).pipe(
        Effect.withTracer(kept.tracer),
      );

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

/** How a span ended, as plain words: `ok`, or the reasons of its Cause, as `reasons` writes them; `open` while it has not ended. */
const howEnded = (exit: Exit.Exit<unknown, unknown> | undefined): ReadonlyArray<string> => {
  if (exit === undefined) {
    return ["open"];
  }

  return Exit.isSuccess(exit) ? ["ok"] : reasons(exit.cause);
};

/** How the step of `message` ended, as `howEnded` writes it. */
const stepEnd = (message: Go): ReadonlyArray<string> => {
  switch (message.ending) {
    case "fail":
      return [`fail refused ${message.id}`];
    case "failAndInterrupt":
      return [`fail refused ${message.id}`, "interrupt"];
    case "die":
      return [`die defect ${message.id}`];
    case "interrupt":
      return ["interrupt"];
    default:
      return ["ok"];
  }
};

// S2. Plant: wrap the `program.step` span around the catch, so it ends with `StepFailed`, and (t) is red.
it.effect.prop(
  "S2 property: a step's span records how it ended: with a success when the step ended well, with a failure holding the same typed error for a typed error, the same defect for a defect, and an interrupt for a step that interrupted itself, and the run span ends well when only typed errors happened",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const prefix = beforeEnd(draw);
      const id = prefix.length;

      const runs = [
        { label: "steps that end well or fail typed", messages: typedSteps(draw) },
        {
          label: "a step that dies",
          messages: [...prefix, ...endingWith(draw, endings(draw).die, "die", id)],
        },
        {
          label: "a step that interrupts itself",
          messages: [...prefix, ...endingWith(draw, endings(draw).die, "interrupt", id)],
        },
      ] as const;

      for (const [index, { label, messages }] of runs.entries()) {
        const made = tracing();

        yield* execute((reads) => stepsProgram(reads)(), messages).pipe(
          Effect.withTracer(made.tracer),
        );

        const spans = made.spans();
        const steps = spans.filter((span) => span.name === "program.step");
        const ran = index === 0 ? messages : messages.slice(0, id + 1);

        expect(
          steps.map((span) => howEnded(span.exit)),
          `${label}: each step span ends as its step did`,
        ).toEqual(ran.map(stepEnd));

        if (index === 0) {
          const run = spans.find((span) => span.name === "program.run");

          expect(howEnded(run?.exit), `${label}: the run span ends well`).toEqual(["ok"]);
        }
      }
    }),
  check(100),
);

/** The calls of a process: one span name each. */
const CALL_SPANS = {
  start: "program.startChild",
  terminate: "program.terminateChild",
  whereis: "program.whereis",
} as const;

// S3. Plant: make a span in the service as well as in the tool, for a start, a terminate or a whereis, and the in-step line of that call is red,
// two spans for one call; run the child under the caller's span, and the root lines are red.
it.effect.prop(
  "S3 property: each process call, in a step or not, makes exactly one span named `program.startChild`, `program.terminateChild` or `program.whereis`, with the target's name, and the caller's when a process called; a child's `program.run` span is a root, linked to the span of the call that started it",
  { calls: callRuns },
  ({ calls }) =>
    Effect.gen(function* () {
      const plain = tracing();

      yield* callRun(calls).pipe(Effect.withTracer(plain.tracer));

      const spans = plain.spans();

      for (const [kind, name] of Object.entries(CALL_SPANS)) {
        const made = spans.filter((span) => span.name === name);

        expect(
          made.map((span) => span.attributes.get("kalfa.program.process")),
          `one ${name} span per call, naming its target`,
        ).toEqual(calls.filter((call) => call.kind === kind).map((call) => call.name));
      }

      const starts = new Set(
        spans.filter((span) => span.name === CALL_SPANS.start).map((span) => span.spanId),
      );

      for (const run of spans.filter((span) => span.name === "program.run")) {
        expect(run.parent, "a child's run span is a root").toBeUndefined();
        expect(
          run.links.filter((link) => starts.has(link)).length,
          "linked to the start that made it",
        ).toBe(1);
      }

      const lab = makeLab();
      const inStep = tracing();

      yield* Effect.gen(function* () {
        const process = yield* Process;

        yield* process.startChild({ name: nameOf("boss"), program: boss }, { id: "boss" });
        yield* send(nameOf("boss"), Spawn.make({ cut: "none", child: "kid:7" }));
        yield* until(
          () => notesOf(lab.bench, "boss/answers").length === 1,
          "the boss started its kid",
        );
        yield* send(nameOf("boss"), Look.make({ child: "kid:7" }));
        yield* until(
          () => notesOf(lab.bench, "boss/look").length === 1,
          "the boss looked its kid up",
        );
        yield* send(nameOf("boss"), End.make({ child: "kid:7" }));
        yield* until(() => notesOf(lab.bench, "boss/end").length === 1, "the boss ended its kid");
      }).pipe(Effect.provide(servicesOf(lab)), Effect.withTracer(inStep.tracer));

      const traced = inStep.spans();
      const stepSpans = new Set(
        traced.filter((span) => span.name === "program.step").map((span) => span.spanId),
      );
      const fromStep = (name: string) =>
        traced.filter(
          (span) => span.name === name && span.attributes.get("kalfa.program.process") === "kid:7",
        );

      expect(
        traced.filter((span) => span.name === CALL_SPANS.start).length,
        "two starts, the app's and the step's, and one span each",
      ).toBe(2);

      for (const name of Object.values(CALL_SPANS)) {
        const made = fromStep(name);

        expect(made.length, `one ${name} span for the call made in a step`).toBe(1);
        expect(
          stepSpans.has(made[0]?.parent ?? ""),
          `${name}: it is the tool's span, in the step's`,
        ).toBe(true);
      }

      const [started] = fromStep(CALL_SPANS.start);

      expect(started?.attributes.get("kalfa.program.caller"), "it names the calling process").toBe(
        "boss",
      );

      const kidRun = traced.find(
        (span) =>
          span.name === "program.run" && span.attributes.get("kalfa.program.name") === "kid",
      );

      expect(kidRun?.parent, "the kid's run span is a root").toBeUndefined();
      expect(kidRun?.links, "linked to the step's start").toEqual([started?.spanId]);
    }),
  { arbitrary: { runs: 50, seed: PROCESS_SEED } },
);

// ---- S4: the spans of links and exit signals

/** One drawn link call: which call, made in a step or on the plain service. */
const linkCalls = Arbitrary.array(
  Arbitrary.all({
    kind: pick(["link", "unlink", "exit"] as const),
    where: pick(["plain", "step"] as const),
  }),
  { minLength: 1, maxLength: 6 },
);

const LINK_SPANS = {
  link: "program.link",
  unlink: "program.unlink",
  exit: "program.exit",
} as const;

// S4. Plant: make a span in the `exit` tool and in the service as well, and the in-step exit is red, two spans for one call; leave the caller
// off the unlink span, and the caller line is red.
it.effect.prop(
  "S4 property: each link, unlink and exit call, in a step or on the plain service, makes exactly one span, `program.link`, `program.unlink` or `program.exit`, with its target, the name for a link and the pid for the others, its caller, and for an exit its signal",
  { calls: linkCalls },
  ({ calls }) =>
    Effect.gen(function* () {
      const lab = makeLab();
      const traced = tracing();

      yield* Effect.gen(function* () {
        const process = yield* Process;
        const a = yield* startNode("a", { traps: true, supervised: false });
        const b = yield* startNode("b", { traps: true, supervised: false });
        const caller = { name: "a", pid: a };

        for (const [index, call] of calls.entries()) {
          if (call.where === "plain") {
            switch (call.kind) {
              case "link":
                yield* process.link(nameOf("b"), caller);
                break;
              case "unlink":
                yield* process.unlink(b, caller);
                break;
              case "exit":
                yield* process.exit(b, "shutdown", { id: `x:${index}`, caller });
                break;
            }

            continue;
          }

          const notes = { link: "a/links", unlink: "a/unlinked", exit: "a/sent" }[call.kind];
          const had = notesOf(lab.bench, notes).length;
          const message = {
            link: LinkTo.make({ target: "b", dieOnce: false }),
            unlink: UnlinkFrom.make({ pid: b }),
            exit: Signal.make({ pid: b, signal: "shutdown", dieOnce: false }),
          }[call.kind];

          yield* send(nameOf("a"), message);
          yield* until(() => notesOf(lab.bench, notes).length > had, `step call ${index} ended`);
        }
      }).pipe(Effect.provide(servicesOf(lab)), Effect.withTracer(traced.tracer));

      const spans = traced.spans();

      for (const [kind, name] of Object.entries(LINK_SPANS)) {
        const made = spans.filter((span) => span.name === name);

        expect(made.length, `one ${name} span per call`).toBe(
          calls.filter((call) => call.kind === kind).length,
        );

        for (const span of made) {
          expect(span.attributes.get("kalfa.program.caller"), `${name} names its caller`).toBe("a");
          expect(
            span.attributes.get(kind === "link" ? "kalfa.program.process" : "kalfa.program.pid") !==
              undefined,
            `${name} names its target`,
          ).toBe(true);

          if (kind === "exit") {
            expect(span.attributes.get("kalfa.program.signal"), "an exit names its signal").toBe(
              "shutdown",
            );
          }
        }
      }
    }),
  { arbitrary: { runs: 30, seed: LINKS_SEED } },
);

// S5. Plant: make a span in the service as well as in the tool, and the in-step line is red, two spans for one send.
it.effect.prop(
  "S5 property: each send, in a step or not, makes exactly one span named `program.send`, with the target's name, and the caller's when a process called: for every drawn run of plain sends, one span per send, repeats included; and a relay's send in its step is one span, the tool's, in the step's span",
  { sends: sendRuns },
  ({ sends }) => {
    const lab = makeLab();
    const plain = tracing();
    const inStep = tracing();

    return Effect.gen(function* () {
      const process = yield* Process;

      for (const target of TARGETS) {
        yield* process.startChild(
          { name: nameOf(target), program: listener },
          { id: `start-${target}` },
        );
      }

      yield* Effect.gen(function* () {
        const first = new Map<string, string>();
        for (const one of sends) {
          const key = one.sender + "/" + one.id;
          const target = first.get(key) ?? one.target;
          first.set(key, target);
          const name = nameOf(one.target);
          const answer = yield* Effect.result(
            process.send(
              name,
              Ping.make({ to: one.target, from: one.sender, id: one.id }),
              optionsOf(one),
            ),
          );
          expect(answer).toEqual(
            target === one.target
              ? Result.void
              : Result.fail(new Process.SendConflict({ process: name })),
          );
        }
      }).pipe(Effect.withTracer(plain.tracer));

      const made = plain.spans().filter((span) => span.name === "program.send");

      expect(
        made.map((span) => [
          span.attributes.get("kalfa.program.process"),
          span.attributes.get("kalfa.program.caller"),
        ]),
        "one program.send span per send, naming its target and its caller",
      ).toEqual(sends.map((one) => [one.target, one.sender === "app" ? undefined : one.sender]));

      yield* Effect.gen(function* () {
        yield* process.startChild({ name: nameOf("relay"), program: relay }, { id: "relay" });
        yield* send(nameOf("relay"), Relay.make({ cut: "none", to: "t:0", label: "spanned" }));
        yield* until(() => notesOf(lab.bench, "relay/answers").length === 1, "the relay sent");
      }).pipe(Effect.withTracer(inStep.tracer));

      const traced = inStep.spans();
      const stepSpans = new Set(
        traced.filter((span) => span.name === "program.step").map((span) => span.spanId),
      );
      // Every program.send span but the law's own plain send to the relay.
      const fromStep = traced.filter(
        (span) =>
          span.name === "program.send" && span.attributes.get("kalfa.program.process") !== "relay",
      );

      expect(fromStep.length, "one program.send span for the send made in a step").toBe(1);
      expect(stepSpans.has(fromStep[0]?.parent ?? ""), "it is the tool's span, in the step's").toBe(
        true,
      );
      expect(fromStep[0]?.attributes.get("kalfa.program.process"), "it names the target").toBe(
        "t:0",
      );
      expect(
        fromStep[0]?.attributes.get("kalfa.program.caller"),
        "it names the calling process",
      ).toBe("relay");
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  { arbitrary: { runs: 50, seed: SEND_SEED } },
);

// S11. Plant: make a span in the service as well as in the tool, for a monitor or a demonitor, and the in-step line of that call is red, two spans
// for one call; leave the ref off the monitor's span, and the plain line is red.
it.effect.prop(
  "S11 property: each monitor and demonitor, in a step or not, makes exactly one span named `program.monitor` or `program.demonitor`, the caller's name on each, the ref on each, and the target's name on a monitor's",
  { calls: monitorRuns },
  ({ calls }) =>
    Effect.gen(function* () {
      const plain = tracing();
      const { pairs } = yield* monitorRun(calls).pipe(Effect.withTracer(plain.tracer));
      const spans = plain.spans();
      const attributesOf = (name: string) =>
        spans
          .filter((span) => span.name === name)
          .map((span) =>
            Object.fromEntries(
              [...span.attributes.entries()].filter(([key]) => key.startsWith("kalfa.")),
            ),
          );

      expect(
        attributesOf("program.monitor"),
        "one span per monitor, with its target, caller and ref",
      ).toEqual(
        pairs.flatMap((pair) =>
          pair.call.kind === "monitor" && pair.real.kind === "monitor"
            ? [
                {
                  "kalfa.program.process": pair.call.target,
                  "kalfa.program.caller": pair.call.watcher,
                  "kalfa.program.ref": pair.real.ref,
                },
              ]
            : [],
        ),
      );
      expect(
        attributesOf("program.demonitor").map((attributes) => attributes["kalfa.program.caller"]),
        "one span per demonitor, with its caller",
      ).toEqual(
        pairs.flatMap((pair) => (pair.call.kind === "demonitor" ? [pair.call.watcher] : [])),
      );
      expect(
        attributesOf("program.demonitor").every(
          (attributes) => typeof attributes["kalfa.program.ref"] === "string",
        ),
        "each demonitor span has its ref",
      ).toBe(true);

      const lab = makeLab();
      const inStep = tracing();

      yield* Effect.gen(function* () {
        yield* Effect.flatMap(Process, (process) =>
          process.startChild(
            { name: nameOf("w"), program: watcher, args: { label: "w" } },
            { id: "w" },
          ),
        );
        yield* send(nameOf("w"), Watch.make({ name: "nobody", cut: "none" }));
        yield* until(() => notesOf(lab.bench, "w/refs").length === 1, "the watcher monitored");
        yield* send(nameOf("w"), Unwatch.make({ ref: String(notesOf(lab.bench, "w/refs")[0]) }));
        yield* until(
          () => notesOf(lab.bench, "w/unwatch").length === 1,
          "the watcher stopped its monitor",
        );
      }).pipe(Effect.provide(servicesOf(lab)), Effect.withTracer(inStep.tracer));

      const traced = inStep.spans();
      const stepSpans = new Set(
        traced.filter((span) => span.name === "program.step").map((span) => span.spanId),
      );
      const ref = notesOf(lab.bench, "w/refs")[0];

      for (const name of ["program.monitor", "program.demonitor"]) {
        const made = traced.filter((span) => span.name === name);

        expect(made.length, `one ${name} span for the call made in a step`).toBe(1);
        expect(
          stepSpans.has(made[0]?.parent ?? ""),
          `${name}: it is the tool's span, in the step's`,
        ).toBe(true);
        expect(
          made[0]?.attributes.get("kalfa.program.caller"),
          `${name}: it names the calling process`,
        ).toBe("w");
        expect(made[0]?.attributes.get("kalfa.program.ref"), `${name}: it carries the ref`).toBe(
          ref,
        );
      }

      expect(
        traced
          .find((span) => span.name === "program.monitor")
          ?.attributes.get("kalfa.program.process"),
        "the monitor names its target",
      ).toBe("nobody");
    }),
  { arbitrary: { runs: 30, seed: PROCESS_SEED } },
);
