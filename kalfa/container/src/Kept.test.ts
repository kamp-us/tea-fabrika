// K7 and K8 on the scripted tool, and what a job may be. They prove refusals and order, never what the real tool does.
import { expect, it } from "@effect/vitest";
import { Deferred, Duration, Effect, Exit, Fiber, Schema, Stream } from "effect";
import * as Arbitrary from "effect/Arbitrary";

import { type Guest, Job, Start } from "./index.ts";
import { bytes, GONE, inTime, type Reply, spec, type Step, world } from "./Tool.test-support.ts";

const limit = { bytes: 100, time: Duration.seconds(1) };
const job = Job.make({ command: ["job"], bytes: 5 });
const nothing = () => Effect.void;
const says = (out: string): Reply => ({ code: 0, out });

/** A kept container, and the scripted world it is in. */
const kept = Effect.fnUntraced(function* () {
  const w = world();
  const s = spec();
  const containers = yield* w.make();
  yield* containers.make(s);
  const { start } = yield* containers.keep(s, nothing);
  w.calls.length = 0;
  return { w, s, start, ...containers.kept(s, start) };
});

/** What the look inside the container says of each state. */
const STATES: ReadonlyArray<readonly [said: string, state: object]> = [
  ["idle\n", { _tag: "Idle" }],
  ["running\n", { _tag: "Running" }],
  ["gone\n", { _tag: "Gone" }],
  [
    "exited 137 5\nend\n\n",
    { _tag: "Ended", status: { _tag: "Exited", code: 137 }, log: bytes("end\n\n") },
  ],
  [
    "signaled SIGKILL 0\n",
    { _tag: "Ended", status: { _tag: "Signaled", signal: "SIGKILL" }, log: bytes("") },
  ],
];
it.effect.each(STATES)("K7 vector: a look that says %j is told as it is", ([said, state]) =>
  Effect.gen(function* () {
    const { w, look } = yield* kept();
    w.breakAt((step) => (step === "program" ? says(said) : undefined));
    expect(yield* look).toEqual(state);
  }),
);

const LOOKS: ReadonlyArray<Step> = ["list container", "inspect running", "program"];
/** What is no answer, at any step. */
const SILENT: ReadonlyArray<readonly [name: string, reply: Reply, reason: string]> = [
  ["hangs", "hang", "failed"],
  ["cannot start", "cannot start", "missing"],
  ...[1, 2, 97, 126, 127, 137, 255].map(
    (code) => [`ends with ${code}`, { code, by: "tool" }, "failed"] as const,
  ),
  // The right words count for nothing from a program that failed.
  ...["idle\n", "running\n", "gone\n", "exited 0 0\n"].map(
    (out) => [`says ${out.trim()} and fails`, { code: 1, out }, "failed"] as const,
  ),
  ["says nothing", says(""), "failed"],
  ["babbles", says("}{ no\n"), "failed"],
];
/** An answer that was cut, or has something more. */
const CUT = [
  "idle",
  "gone\ngone\n",
  "running\nx",
  "exited 0 5\nend\n",
  "exited 0 5\nend\n\nx",
  "exited 0\n",
  "exited x 0\n",
  "signaled 0\n",
  "signaled SIGKILL 1\n",
];
it.effect.each([
  ...LOOKS.flatMap((step) =>
    SILENT.map(([name, reply, reason]) => ({ step, name, reply, reason })),
  ),
  ...CUT.map((out) => ({
    step: "program" as Step,
    name: `says ${JSON.stringify(out)}`,
    reply: says(out),
    reason: "failed",
  })),
  ...["stopping", "unknown", ""].map((state) => ({
    step: "inspect running" as Step,
    name: `is ${JSON.stringify(state)}`,
    reply: says(
      JSON.stringify([{ configuration: { mounts: [] }, status: { state, networks: [] } }]),
    ),
    reason: "failed",
  })),
])("K7 a look and a stop are refused when $step $name", ({ step, reply, reason }) =>
  Effect.gen(function* () {
    const { w, look, stop } = yield* kept();
    w.breakAt((now) => (now === step ? reply : undefined));
    for (const call of [look, stop]) {
      expect((yield* inTime(Effect.flip(call))).reason).toBe(reason);
      expect(w.steps()).toContain(step);
    }
    expect(w.children()).toBe(0);
  }),
);

it.effect("K7 a container that is stopped or not there is gone, and nothing is asked of it", () =>
  Effect.gen(function* () {
    for (const there of [true, false]) {
      const { w, s, look, stop, run } = yield* kept();
      if (there) w.things.container.get(s.name)!.running = false;
      else w.things.container.delete(s.name);
      expect(yield* look).toEqual({ _tag: "Gone" });
      yield* stop;
      expect((yield* Effect.flip(run(job))).reason).toBe("failed");
      const changes = w.steps().filter((step) => /^(start|stop|create|delete)/.test(step));
      expect(changes).toEqual([]);
      expect(w.things.container.get(s.name)?.running).toBe(there ? false : undefined);
    }
  }),
);

it.effect("K7 a stop of a job that goes on, and a job that did not start, are refused", () =>
  Effect.gen(function* () {
    const { w, look, stop, run, s } = yield* kept();
    const answer = (reply: Reply) => w.breakAt((step) => (step === "program" ? reply : undefined));
    answer(says("running\n"));
    expect((yield* Effect.flip(stop)).reason).toBe("failed");
    answer(says("started\n"));
    yield* run(job);
    for (const [reply, reason] of [
      ["hang", "failed"],
      ["cannot start", "missing"],
      [{ code: 1, out: "started\n" }, "failed"],
      [says(""), "failed"],
      [says("a job was started before\n"), "failed"],
      [{ code: 97, err: GONE, by: "tool" }, "rules"],
      [{ code: 97, err: GONE }, "failed"],
    ] as const) {
      answer(reply);
      expect((yield* inTime(Effect.flip(run(job)))).reason, JSON.stringify(reply)).toBe(reason);
    }
    // Someone else's container has the name now.
    w.breakAt(undefined);
    const thing = w.things.container.get(s.name)!;
    w.things.container.set(s.name, { ...thing, labels: {} });
    w.calls.length = 0;
    for (const call of [Effect.asVoid(look), stop, run(job)])
      expect((yield* Effect.flip(call)).reason).toBe("foreign");
    expect(new Set(w.steps())).toEqual(new Set(["list container"]));
  }),
);

const Outcome = Schema.Literals([
  "passes",
  "fails",
  "dies",
  "is interrupted",
  "loses its container",
]);
it.effect.prop(
  "K8 a container is left running only when `ready` passed, and its guest ends either way",
  { outcome: Outcome, value: Schema.String, before: Schema.Boolean },
  ({ outcome, value, before }) =>
    Effect.gen(function* () {
      const w = world();
      const s = spec();
      const containers = yield* w.make();
      yield* containers.make(s);
      const running = () => w.things.container.get(s.name)?.running;
      // It may run from an earlier keep, and that is no reason to leave it.
      const old = before ? (yield* containers.keep(s, nothing)).start : undefined;
      let guest: Guest | undefined;
      const reached = yield* Deferred.make<void>();
      const fiber = yield* Effect.forkChild(
        containers.keep(s, (given) =>
          Effect.gen(function* () {
            guest = given;
            expect(running()).toBe(true);
            expect(yield* given.read(["cat"], limit, Stream.make(bytes(value)))).toEqual(
              bytes(value),
            );
            // The name is held, so nobody restarts the container under us.
            const second = yield* Effect.forkChild(containers.keep(s, nothing));
            for (let turn = 0; turn < 50; turn++) yield* Effect.yieldNow;
            expect(second.pollUnsafe()).toBeUndefined();
            yield* Fiber.interrupt(second);
            yield* Deferred.succeed(reached, undefined);
            if (outcome === "fails") return yield* Effect.fail("no" as const);
            if (outcome === "dies") return yield* Effect.die("a fault");
            if (outcome === "is interrupted") return yield* Effect.never;
            // The last thing a keep does inside then finds nobody.
            if (outcome === "loses its container") w.restart(s.name);
            return value;
          }),
        ),
      );
      yield* Effect.raceFirst(Deferred.await(reached), Fiber.await(fiber));
      if (outcome === "is interrupted") yield* Fiber.interrupt(fiber);
      const exit = yield* Fiber.await(fiber);
      expect(running()).toBe(outcome === "passes");
      expect(w.children()).toBe(0);
      w.calls.length = 0;
      expect((yield* Effect.flip(guest!.read(["cat"], limit))).reason).toBe("failed");
      expect(w.calls).toEqual([]);
      if (Exit.isSuccess(exit)) {
        expect(outcome).toBe("passes");
        expect(exit.value.value).toBe(value);
        expect(exit.value.start).toBe(w.things.container.get(s.name)?.table?.name);
        expect(Schema.is(Start)(exit.value.start)).toBe(true);
        expect(exit.value.start).not.toBe(old);
      } else expect(outcome).not.toBe("passes");
      // The name is free again.
      yield* containers.keep(s, nothing).pipe(Effect.timeout("1 hour"), inTime);
    }),
);

it.effect("K8 a refused start keeps nothing running, and never asks for `ready`", () =>
  Effect.gen(function* () {
    for (const last of ["rights", "reach", "load", "refused", "count"] as const)
      for (const reply of ["hang", { code: 1 }] as const) {
        const w = world();
        const s = spec();
        const containers = yield* w.make();
        yield* containers.make(s);
        w.breakAt((step) => (step === last ? reply : undefined));
        let asked = false;
        yield* inTime(Effect.flip(containers.keep(s, () => Effect.sync(() => (asked = true)))));
        expect(asked).toBe(false);
        expect(w.things.container.get(s.name)?.running).toBe(false);
      }
    // What is not ours is not stopped either.
    const w = world();
    const s = spec();
    const containers = yield* w.make();
    yield* containers.make(s);
    w.restart(s.name);
    const other = { ...s, labels: { "test.owner": "two" } };
    expect((yield* Effect.flip(containers.keep(other, nothing))).reason).toBe("foreign");
    expect(w.things.container.get(s.name)?.running).toBe(true);
  }),
);

const word = Schema.Union([
  Schema.Literals(["cat", "a=b", "=", "--", "-c", "", "a\0b", "/bin/x", "ü ş", "$(id)"]),
  Schema.String,
]);
it.effect.prop(
  "K8 a job reaches the tool word for word, or is refused before the tool is asked",
  {
    program: word,
    arg: word,
    cwd: Schema.Union([Schema.Literals(["/session/a", "a", "", "/", "/a\0"]), Schema.String]),
    bytes: Schema.Union([Schema.Literals([0, -1, 1, 1.5, 8193, 2 ** 24, 2 ** 24 + 1]), Schema.Int]),
  },
  ({ program, arg, cwd, bytes: most }) =>
    Effect.gen(function* () {
      const { w, run } = yield* kept();
      w.breakAt((step) => (step === "program" ? says("started\n") : undefined));
      const one: Job = { command: [program, arg], cwd, bytes: most, wait: Duration.seconds(1) };
      // `env` starts the job. It would take a name with `=` for a variable, and the next word for the program.
      const takes =
        program !== "" &&
        !/[=\0]/.test(program) &&
        !arg.includes("\0") &&
        /^\/[^\0]*$/.test(cwd) &&
        Number.isInteger(most) &&
        most >= 1 &&
        most <= 2 ** 24;
      const exit = yield* Effect.exit(run(one));
      expect(Exit.isSuccess(exit)).toBe(takes);
      if (!takes) return expect(w.calls).toEqual([]);
      const { args } = w.calls.find(({ step }) => step === "program")!;
      const told = (text: string) => new TextDecoder().decode(bytes(text));
      expect(args.slice(-2)).toEqual([told(program), told(arg)]);
      const user = args.indexOf("/usr/bin/setpriv");
      expect(args.slice(user)).toContain(`--chdir=${told(cwd)}`);
      expect(args.slice(user).filter((each) => each.startsWith("TMPDIR=/session/"))).toHaveLength(
        1,
      );
      expect(args.findIndex((each) => each.startsWith("kalfa_"))).toBeLessThan(user);
    }),
);

it.effect("K8 no start but one a keep gave, or its saved text, is asked for", () =>
  Effect.gen(function* () {
    const w = world();
    const s = spec();
    const containers = yield* w.make();
    yield* containers.make(s);
    const { start } = yield* containers.keep(s, nothing);
    expect(yield* Schema.decodeUnknownEffect(Start)(String(start))).toBe(start);
    const texts = yield* Arbitrary.sampleEffect(Arbitrary.schema(Schema.String), { count: 50 });
    for (const text of ["", "kalfa_", `${start}\n`, `../${start}`, `${start}0`, ...texts]) {
      expect(Schema.is(Start)(text)).toBe(false);
      // A text that went around the type is refused all the same.
      const { look, stop, run } = containers.kept(s, text as Start);
      w.calls.length = 0;
      for (const call of [Effect.asVoid(look), stop, run(job)])
        expect((yield* Effect.flip(call)).reason).toBe("failed");
      expect(w.calls).toEqual([]);
    }
  }),
);
