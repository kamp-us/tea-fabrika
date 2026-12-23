// A script's step asks for an answer no older than an age, and the process that serves it says how often it can check (ticket 3831, laws M1
// and M2). Each expected line comes from the law's own numbers, never from the code.
import { expect, it } from "@effect/vitest";
import type { Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Logger,
  Result,
  Schema,
} from "effect";

import { blank, endedAs, room, world } from "./Bindings.test-support.ts";
import { accepting, answer, maxAge, wake } from "./Defaults.test-support.ts";
import { native } from "./Pack.test-support.ts";
import { until } from "./ProviderCalls.test-support.ts";
import { read } from "./Send.test-support.ts";
import { draws } from "./Tree.test-support.ts";

const operation = {
  operation: "watch",
  version: "1",
  input: Schema.Int,
  answer: Schema.Int,
  events: {},
};
const need = { ...operation, role: "changes", path: ["watch"] };
const asked = { ...need, age: { _tag: "argument", name: "every" } } as const;
const fixed = { ...need, age: { _tag: "fixed", value: Duration.seconds(30) } } as const;
class Asked extends Context.Service<Asked, Program.Provider<typeof asked>>()("ages/asked") {}
class Fixed extends Context.Service<Fixed, Program.Provider<typeof fixed>>()("ages/fixed") {}
const go = { go: Schema.Int.annotate({ actions: [] }) };
const verify = Program.make("verify", {
  ...blank,
  args: { every: Schema.optionalKey(Schema.Duration) },
  inputs: go,
  needs: [{ service: Asked, contract: asked }] as const,
});
const steady = Program.make("steady", {
  ...blank,
  inputs: go,
  needs: [{ service: Fixed, contract: fixed }] as const,
});
const intervals = {
  shortest: Schema.optionalKey(Schema.Duration),
  pause: Schema.optionalKey(Schema.Duration),
  other: Schema.optionalKey(Schema.Duration),
};
/** A program that serves the watch and names `argument` as its shortest interval, or names none. */
const serving = (name: string, argument?: keyof typeof intervals) =>
  Program.make(name, {
    ...blank,
    args: intervals,
    provides: [
      // Another operation, and another version of the same one, each with an interval of its own.
      { ...operation, operation: "peek", minimum: { argument: "other" } },
      { ...operation, version: "2", minimum: { argument: "other" } },
      { ...operation, ...(argument && { minimum: { argument } }) },
    ],
  });
const slow = serving("slow", "shortest");
const installed = [
  Program.make("config", { ...blank, provides: [maxAge] }),
  slow,
  serving("later", "pause"),
  serving("silent"),
].map((declaration) => {
  const implementation = Program.implement(declaration as typeof slow, { inputs: {} });
  const name = declaration.name === "config" ? "/etc/config" : declaration.name;
  const program = Result.getOrThrow(Program.bind({ declaration, implementation }, { name }));
  return { program, declared: [name, declaration as Program.Declaration] as const };
});
const [settings, slowly, later, silent] = installed.map(({ program }) => program);

type Options = NonNullable<Parameters<typeof world>[1]>;
/** One project whose scripts have steps that need a watch, and every line its host logged. */
const bed = Effect.fnUntraced(function* (
  draw: Parameters<typeof world>[0],
  files: Readonly<Record<string, string>>,
  options: Options = {},
) {
  const f = yield* world(draw, {
    hosted: true,
    wait: Duration.seconds(30),
    recheck: Duration.seconds(8),
    natives: [
      native("verify", {
        declaration: verify,
        implementation: Program.implement(verify, {
          inputs: { go: (n) => Effect.flatMap(Asked, (watch) => watch.call(n)) },
        }),
      }),
      native("steady", {
        declaration: steady,
        implementation: Program.implement(steady, {
          inputs: { go: (n) => Effect.flatMap(Fixed, (watch) => watch.call(n)) },
        }),
      }),
      native("slow", {
        declaration: slow,
        implementation: Program.implement(slow, { inputs: {} }),
      }),
    ],
    scripts: { root: "top", files, actors: { config: 0 } },
    extra: {
      programs: installed.map(({ program }) => program),
      declared: installed.map(({ declared }) => declared),
      services: Context.empty(),
    },
    ...options,
  });
  const service = yield* f.start("config", settings);
  /** Start the watch's server under its one name. */
  const provider = (args: object, program = slowly!, at = room) =>
    f.start("svc", program, at, false, { other: Duration.millis(1), ...args });
  const replace = Effect.fnUntraced(function* (args: object, program = slowly!) {
    yield* f.stop(Process.Name.make("svc"));
    return yield* provider(args, program);
  });
  const config = { _tag: "process", role: "config", to: service } as const;
  const lent = (to: Effect.Success<ReturnType<typeof provider>>) =>
    [{ _tag: "process", role: "changes", to }, config] as const;
  /** Real time, for a job that should have moved and did not. A passing run never waits for it. */
  const pause = Effect.promise(() => new Promise<void>((done) => setTimeout(done, 10_000)));
  type Job = Pick<Effect.Success<ReturnType<typeof f.launch>>, "to">;
  /** The first step of a job started, or the job ended, or neither. */
  const settled = ({ to }: Job) =>
    Effect.raceFirst(
      Effect.as(f.child(Process.Name.make("flow/" + to.id + "/0")), "started"),
      Effect.raceFirst(Effect.as(f.released(to.name), "ended"), Effect.as(pause, "stuck")),
    );
  /** How many of a job's own steps were ever started. */
  const steps = ({ to }: Job) =>
    Effect.map(
      Effect.forEach([0, 1, 2], (slot) => f.rows(Process.Name.make("flow/" + to.id + "/" + slot))),
      (all) => all.flat().filter((row) => row.type === "starting").length,
    );
  /** The job ended before any step, for its age, and waited for nothing. */
  const refused = Effect.fnUntraced(function* (job: Job) {
    expect(yield* settled(job)).toBe("ended");
    expect(yield* endedAs(f, job.to, "AgeRefused")).toBe(true);
    expect(yield* steps(job)).toBe(0);
    expect(yield* read(f.ledger, "os/binding-deadlines")).toEqual([]);
  });
  /** The script a job started in this place, as a job of its own. */
  const nested = Effect.fnUntraced(function* (job: Job, slot: number) {
    const name = Process.Name.make("flow/" + job.to.id + "/" + slot);
    return { to: { ...job.to, name, id: (yield* f.child(name)).id! } };
  });
  return { ...f, provider, replace, lent, config, pause, settled, steps, refused, nested };
});
type Bed = Effect.Success<ReturnType<typeof bed>>;
/** Run one law on a bed of its own. `told` has every line the host logged about how often something checks. */
const on = <A, E, R>(
  draw: Parameters<typeof world>[0],
  files: Readonly<Record<string, string>>,
  law: (f: Bed, told: readonly string[]) => Effect.Effect<A, E, R>,
  options?: Options,
) => {
  const told: string[] = [];
  const logger = Logger.map(Logger.formatStructured, ({ message }) => {
    const text = Array.isArray(message) ? message.join(" ") : String(message);
    if (text.includes("@changes")) told.push(text);
  });
  return bed(draw, files, options).pipe(
    Effect.flatMap((f) => law(f, told)),
    Effect.provide(Logger.layer([logger])),
    Effect.scoped,
  );
};

const upTo = (maximum: number, minimum = 1) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const times = { arbitrary: { runs: runsFor({ fast: 3, full: 6 }) }, timeout: 240_000 };
const seconds = Duration.seconds;
const written = (n: number) => (n % 60 === 0 ? n / 60 + "min" : n + "sec");
const rarer = (step: string, age: number, shortest: number) =>
  `Step ${step} needs watch from @changes checked every ${written(age)}, but @changes checks no more often than every ${written(shortest)}. Give ${written(shortest)} or longer.`;
const unsaid = (step: string, age: number) =>
  `Step ${step} needs watch from @changes checked every ${written(age)}, but @changes does not say how often it can check.`;
const plain = "from . use verify\nargs --age\nverify --every $age as v";

// M1. Plants: let only a longer age pass, and `equal` is red; take the interval of another operation or version, and `shorter` is red; let an interval nobody says pass, and the last three are red.
it.effect.prop(
  "M1 property: an age passes when it is equal to or longer than the shortest interval the running process was started with, and is refused when shorter or when that process says none, was started without it or saved one that cannot be read",
  { ...draws, shortest: upTo(600, 2), by: upTo(300) },
  ({ shortest, by, ...draw }) =>
    Effect.gen(function* () {
      let garbled = false;
      const change = (tx: Transaction): Transaction => ({
        ...tx,
        read: (stream, ...rest) => {
          const page = tx.read(stream, ...rest);
          if (!garbled || stream !== ProcessLedger.streamOf(Process.Name.make("svc"))) return page;
          const text = JSON.stringify(page.entries).replaceAll(
            /"shortest":\{[^}]*\}/gu,
            '"shortest":"soon"',
          );
          return { ...page, entries: JSON.parse(text) };
        },
      });
      const less = Math.max(1, shortest - by);
      const cases = [
        ["shorter", less, { shortest: seconds(shortest) }, rarer("v", less, shortest)],
        ["equal", shortest, { shortest: seconds(shortest) }, undefined],
        ["longer", shortest + by, { shortest: seconds(shortest) }, undefined],
        ["silent", shortest, { shortest: seconds(1) }, unsaid("v", shortest)],
        ["unsaved", shortest, { pause: seconds(1) }, unsaid("v", shortest)],
        ["unreadable", shortest, { shortest: seconds(1) }, unsaid("v", shortest)],
      ] as const;
      for (const [kind, age, args, why] of cases)
        yield* on(
          draw,
          { top: plain },
          (f, told) =>
            Effect.gen(function* () {
              const svc = yield* f.provider(args, kind === "silent" ? silent : slowly);
              garbled = kind === "unreadable";
              const job = yield* f.launch(f.lent(svc), room, { args: { age: seconds(age) } });
              if (why === undefined) expect(yield* f.settled(job), kind).toBe("started");
              else yield* f.refused(job);
              garbled = false;
              expect(told, kind).toEqual(why === undefined ? [] : [why]);
            }),
          { change },
        );
    }),
  times,
);

// M2. Plants: check only the top script's own steps, and `nested` is red; check before the default is read, and `default` is red;
// stop after the first age, and `second step` is red.
it.effect.prop(
  "M2 property: a job whose one step asks too often starts nothing at all, wherever the step is and wherever its age comes from, and the line names the step",
  { ...draws, short: upTo(29) },
  ({ short, ...draw }) => {
    const first = "from . use listener, verify, steady, inner\nlistener as other\n";
    const inner = (age: number) => `from . use verify\nverify --every ${age}sec`;
    const deep = (age: number) => ({ middle: "from . use inner\ninner as m", inner: inner(age) });
    const every = "use @config\nargs --age = @config.maxAge\n";
    // The process checks no more often than every 60 seconds, or 30 where the step's age is always 30.
    const cases = [
      [
        "given in the line",
        (n: number) => ({ top: first + `verify --every ${n}sec`, inner: inner(60) }),
        "verify",
      ],
      [
        "default",
        () => ({ top: every + first + "verify --every $age as v", inner: inner(60) }),
        "v",
      ],
      ["fixed", () => ({ top: first + "steady as s", inner: inner(60) }), "s"],
      [
        "second step",
        (n: number) => ({
          top: first + `verify --every 60sec as ok\nverify --every ${n}sec as v`,
          inner: inner(60),
        }),
        "v",
      ],
      ["nested", (n: number) => ({ top: first + "inner as i", inner: inner(n) }), "i > verify"],
      [
        "deeper",
        (n: number) => ({
          top: "from . use listener, middle\nlistener as other\nmiddle",
          ...deep(n),
        }),
        "middle > m > verify",
      ],
      [
        "fixed and nested",
        () => ({
          top: first + "inner as i",
          inner: every + "from . use verify, steady\nverify --every $age as v\nsteady as s",
        }),
        "i > s",
      ],
    ] as const;
    return Effect.forEach(
      cases,
      ([kind, files, step]) =>
        Effect.forEach(
          [true, false],
          (often) =>
            on(draw, files(often ? short : 60), (f, told) =>
              Effect.gen(function* () {
                const fast = kind.startsWith("fixed");
                const least = fast && !often ? 30 : 60;
                const age = fast ? 30 : short;
                const activate = yield* accepting(f);
                yield* activate("one", [answer(often ? short : 60)]);
                const svc = yield* f.provider({ shortest: seconds(least) });
                const job = yield* f.launch(f.lent(svc));
                if (often) {
                  yield* f.refused(job);
                  expect(told, kind).toEqual([rarer(step, age, 60)]);
                } else {
                  expect(yield* f.settled(job), kind).toBe("started");
                  expect(told, kind).toEqual([]);
                }
              }),
            ),
          { discard: true },
        ),
      { discard: true },
    );
  },
  times,
);

// M2, which process counts. Plant: take the interval from the program the launch chose, not from the one that runs.
it.effect.prop(
  "M2 property: when the process was replaced before the job's first step, the interval of the one that runs counts, by the argument its own program names",
  { ...draws, age: upTo(300, 2), by: upTo(300) },
  ({ age, by, ...draw }) =>
    Effect.forEach(
      ["slower", "faster"] as const,
      (kind) =>
        on(draw, { top: plain }, (f, told) =>
          Effect.gen(function* () {
            const [least, most] = [Duration.millis(1), seconds(age + by)];
            const [good, bad] = [
              { shortest: most, pause: least },
              { shortest: least, pause: most },
            ];
            const svc = yield* f.provider(kind === "slower" ? bad : good);
            const job = yield* f.register(f.lent(svc), room, { args: { age: seconds(age) } });
            yield* f.replace(kind === "slower" ? bad : good, later);
            yield* job.submit(wake);
            if (kind === "slower") yield* f.refused(job);
            else expect(yield* f.settled(job)).toBe("started");
            expect(told).toEqual(kind === "slower" ? [rarer("v", age, age + by)] : []);
          }),
        ),
      { discard: true },
    ),
  times,
);

// M2, a called script's own default. Plant: let a called script check nothing.
it.effect.prop(
  "M2 property: a called script whose own default asks too often ends at its own start, before any of its steps",
  { ...draws, age: upTo(59) },
  ({ age, ...draw }) =>
    on(
      draw,
      {
        top: "from . use inner\ninner as i",
        inner:
          "use @config\nfrom . use listener, verify\nargs --age = @config.maxAge\nlistener as other\nverify --every $age as v",
      },
      (f, told) =>
        Effect.gen(function* () {
          const activate = yield* accepting(f);
          yield* activate("one", [answer(age)]);
          const svc = yield* f.provider({ shortest: seconds(60) });
          const job = yield* f.launch(f.lent(svc));
          expect(yield* f.settled(job)).toBe("started");
          yield* f.refused(yield* f.nested(job, 0));
          expect(told).toEqual([rarer("v", age, 60)]);
        }),
    ),
  times,
);

// M2, access. Plant: write the line before the check of the sender's access.
it.effect.prop(
  "M2 property: a sender who may not use the process's room reads no interval, and the job ends for its age only at a sender who may",
  { ...draws, age: upTo(59) },
  ({ age, ...draw }) => {
    let allowed = false;
    return on(
      draw,
      { top: plain },
      (f, told) =>
        Effect.gen(function* () {
          const svc = yield* f.provider({ shortest: seconds(60) }, slowly, "elsewhere");
          const job = yield* f.launch(f.lent(svc), room, { args: { age: seconds(age) } });
          yield* f.saved(job.to, 1);
          expect(told).toEqual([]);
          expect(yield* f.steps(job)).toBe(0);
          allowed = true;
          yield* job.submit(wake);
          yield* f.refused(job);
          expect(told).toEqual([rarer("v", age, 60)]);
        }),
      { verify: (_, at) => (at === "elsewhere" ? allowed : undefined) },
    );
  },
  times,
);

// M2, a job that has started. Plants: check on every input; check again although the steps have started; let a called script check what its caller
// already checked.
it.effect.prop(
  "M2 property: a job whose steps have started does not end for its age when a slower process takes the name, also after a crash before its first state was saved and in a script it had yet to start: its step's call waits, and goes to a process that is fast enough",
  { ...draws, age: upTo(59) },
  ({ age, ...draw }) =>
    Effect.forEach(
      ["saved", "unsaved", "nested"] as const,
      (cut) =>
        Effect.gen(function* () {
          const reached = yield* Deferred.make<void>();
          const over = yield* Deferred.make<void>();
          yield* Effect.addFinalizer(() => Deferred.succeed(over, undefined));
          let hold = Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(over));
          let first = "";
          const swapped = yield* Deferred.make<void>();
          let swap: Effect.Effect<unknown> = Effect.void;
          yield* on(
            draw,
            cut === "nested"
              ? {
                  top: "from . use inner\ninner as i\ninputs go i.go",
                  inner: `from . use verify\nverify --every ${age}sec as v\ninputs go v.go`,
                }
              : { top: `from . use verify\nverify --every ${age}sec as v\ninputs go v.go` },
            (f, told) =>
              Effect.gen(function* () {
                const svc = yield* f.provider({ shortest: seconds(age) });
                const job = yield* f.register(f.lent(svc));
                const slower = Effect.orDie(f.replace({ shortest: seconds(60) }));
                first = job.step(0);
                // Once, before the called script hears its first message. A second swap would leave nobody there for a moment.
                if (cut === "nested")
                  swap = Effect.suspend(() => {
                    swap = Effect.void;
                    return Effect.andThen(slower, Deferred.succeed(swapped, undefined));
                  });
                yield* job.submit(wake);
                if (cut === "unsaved") yield* Deferred.await(reached);
                else expect(yield* f.settled(job)).toBe("started");
                hold = Effect.void;
                if (cut === "nested") yield* Deferred.await(swapped);
                else {
                  if (cut === "saved") yield* f.saved(job.to, 1);
                  yield* slower;
                  yield* cut === "saved" ? f.restart : f.up;
                }
                yield* job.submit({ _tag: "go", data: 7 });
                const heard = Effect.raceFirst(
                  Effect.as(f.called(1), "answered"),
                  Effect.raceFirst(
                    Effect.as(f.released(job.to.name), "ended"),
                    Effect.as(f.pause, "stuck"),
                  ),
                );
                // The line is the step's own call: a runner that finds nobody saves a deadline too, and says nothing.
                const waits = Effect.promise(
                  () => new Promise<void>((done) => setTimeout(done, 5)),
                ).pipe(Effect.repeat({ until: () => told.length > 0 }), Effect.as("waits"));
                expect(yield* Effect.raceFirst(waits, heard), cut).toBe("waits");
                expect(f.calls).toEqual([]);
                yield* f.replace({ shortest: seconds(age) });
                yield* until((yield* Clock.currentTimeMillis) + 9000);
                expect(yield* heard, cut).toBe("answered");
                expect(f.calls.map(({ n }) => n)).toEqual([7]);
                expect(yield* f.steps(job)).toBe(1);
                expect(told).toEqual([rarer("v", age, 60)]);
              }),
            {
              afterFact: (name, type) =>
                cut === "unsaved" && name === first && type === "started"
                  ? Effect.suspend(() => hold)
                  : Effect.void,
              beforeDispatch: (name) =>
                name === first ? Effect.suspend(() => Effect.asVoid(swap)) : Effect.void,
            },
          );
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  times,
);

// M2, what this check leaves to the call. Plant: refuse a role a step of the script holds, since nothing runs there yet.
it.effect.prop(
  "M2 property: a watch served by a step of the script itself, or of its caller, is passed over, and so is a step that gives no age",
  { ...draws, age: upTo(59) },
  ({ age, ...draw }) =>
    Effect.gen(function* () {
      const own = "from . use slow, verify, inner\nslow --shortest 60sec as s\n";
      const inner = `from . use verify\nverify --every ${age}sec as v`;
      // A called script that takes its age from its own default checks it by itself, when the step of its caller may already run.
      const asks =
        "use @config\nfrom . use verify\nargs --age = @config.maxAge\nverify --every $age as v";
      for (const [last, called] of [
        [`verify --every ${age}sec with { changes: @s } as v`, inner],
        ["inner with { changes: @s } as i", inner],
        ["inner with { changes: @s } as i", asks],
      ] as const)
        yield* on(draw, { top: own + last, inner: called }, (f, told) =>
          Effect.gen(function* () {
            const activate = yield* accepting(f);
            yield* activate("one", [answer(age)]);
            const job = yield* f.launch([f.config]);
            expect(yield* f.settled(job)).toBe("started");
            if (last.startsWith("inner"))
              expect(yield* f.settled(yield* f.nested(job, 1))).toBe("started");
            expect(told).toEqual([]);
          }),
        );
      yield* on(draw, { top: "from . use verify\nverify as v" }, (f, told) =>
        Effect.gen(function* () {
          const job = yield* f.launch(f.lent(yield* f.provider({}, silent)));
          expect(yield* f.settled(job)).toBe("started");
          expect(told).toEqual([]);
        }),
      );
    }),
  times,
);
