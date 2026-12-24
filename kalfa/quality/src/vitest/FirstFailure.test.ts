import { expect, it, layer } from "@effect/vitest";
import { Arbitrary, Cause, Data, Effect, Layer, Schema } from "effect";
import * as Swapped from "effect/Arbitrary";
import fc from "fast-check";
import { afterAll, beforeAll, describe, vi } from "vitest";

import { runsFor } from "./Depth.ts";
import { SEED } from "./Seed.ts";

// A law's first failure is on stderr before either property engine looks for a smaller case, and nothing else about the
// law changes. Every law here goes through the real setup file. The `effect` root's `checkEffect` is the real one: only
// the `effect/Arbitrary` path is swapped. Stderr is held back while a planted law fails, so no planted fault reaches
// the log. Plants are in the commit body.

const RUNS = { runs: runsFor({ fast: 60, full: 300 }) };

const upTo = (maximum: number) => Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));

/** Holds stderr back and adds what is written to `heard`, until its `mockRestore`. */
const holdStderr = (heard: Array<string>) =>
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    heard.push(String(chunk));

    return true;
  });

/** Runs `check` with stderr held back: its result, and what it wrote. */
const hearing = Effect.fnUntraced(function* <A, E, R>(check: Effect.Effect<A, E, R>) {
  const heard: Array<string> = [];
  const result = yield* Effect.acquireUseRelease(
    Effect.sync(() => holdStderr(heard)),
    () => check,
    (held) => Effect.sync(() => held.mockRestore()),
  );

  return { result, written: heard.join("") };
});

const SETTINGS = { check: { seed: SEED }, sample: { seed: SEED } };

/** Runs `check` with none of Effect's global settings, then puts back the ones the setup file makes. */
const withoutSettings = <A, E, R>(check: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => Arbitrary.configureGlobal({})),
    () => check,
    () => Effect.sync(() => Arbitrary.configureGlobal(SETTINGS)),
  );

/** What `pattern` finds in the text, or undefined with none or more than one. */
const only = (written: string, pattern: RegExp): string | undefined => {
  const found = [...written.matchAll(pattern)];

  return found.length === 1 ? found[0]?.[1] : undefined;
};

/** A tagged error whose message is empty: only its fields say what went wrong. */
class Refused extends Data.TaggedError("Refused")<{
  readonly told: unknown;
  readonly cause?: unknown;
}> {}

describe("F1: a law whose search for a smaller case stalls", () => {
  /** The planted laws' time limit: long enough for a first draw on a busy machine. The stall takes the rest of it. */
  const STALLED = { fails: true, timeout: 1_000 };
  const N = { n: upTo(1_000) };
  const heard: Array<string> = [];
  const heardAtStall = new Map<string, string>();
  const held: Array<{ readonly mockRestore: () => void }> = [];

  // `@effect/vitest` also logs a red law's cause to the console, so a planted one is held back there too.
  beforeAll(() => {
    held.push(
      holdStderr(heard),
      vi.spyOn(console, "log").mockImplementation(() => {}),
    );
  });
  afterAll(() => {
    for (const each of held) each.mockRestore();
  });

  /** A law's body: true to pass, the fault on the first failing draw, and false, "stall now", on the second one. */
  const planted = (law: string) => {
    let failed = false;

    return (n: number): boolean => {
      if (n <= 20 || heardAtStall.has(law)) return true;

      if (!failed) {
        failed = true;
        throw new AggregateError(
          [new Refused({ told: `the inner fault of ${law}` })],
          `the original fault of ${law}`,
          { cause: new Error(`the root cause of ${law}`) },
        );
      }

      heardAtStall.set(law, heard.join(""));

      return false;
    };
  };

  const effectful = planted("effect law");
  it.effect.prop(
    "effect law",
    N,
    ({ n }) => Effect.suspend(() => (effectful(n) ? Effect.void : Effect.never)),
    STALLED,
  );

  const plain = planted("plain law");
  it.prop(
    "plain law",
    N,
    ({ n }) => {
      if (plain(n)) return;
      const end = performance.now() + STALLED.timeout;
      while (performance.now() < end);
    },
    STALLED,
  );

  const layered = planted("layered law");
  layer(Layer.empty)("in a layer", (it) => {
    it.effect.prop(
      "layered law",
      N,
      ({ n }) => Effect.suspend(() => (layered(n) ? Effect.void : Effect.never)),
      STALLED,
    );
  });

  const fastCheck = planted("fast-check law");
  it("fast-check law", STALLED, () =>
    fc.assert(
      fc.asyncProperty(fc.nat(1_000), async (n) => {
        if (!fastCheck(n)) await new Promise(() => {});
      }),
    ),
  );

  it.each(["effect law", "plain law", "layered law", "fast-check law"])(
    "%s: the whole original error, the law's name and its replay data were out before the stall",
    (law) => {
      const written = heardAtStall.get(law) ?? "";
      const own = written.slice(written.lastIndexOf("First failure of"));
      for (const part of ["original fault", "inner fault", "root cause"]) {
        expect(own).toContain(`the ${part} of ${law}`);
      }

      expect(own.split("\n")[0]).toContain(law);
      expect(own).toMatch(/^Replay: ./m);
    },
  );
});

/** How often each law's planted check failed at its first run, and at a later one. */
const reach = { F2: { first: 0, later: 0 }, F3: { first: 0, later: 0 } };

it.effect.prop(
  "F2: an Effect check gives the real engine's own result, runs the law on the same draws, and writes the input and the replay of its first failure",
  {
    limit: Schema.Union([upTo(100), upTo(1_100)]),
    seed: Schema.UndefinedOr(Schema.Int),
    runs: Schema.UndefinedOr(upTo(80).check(Schema.isGreaterThan(0))),
    concurrency: upTo(4).check(Schema.isGreaterThan(0)),
    maxShrinks: Schema.UndefinedOr(upTo(40).check(Schema.isGreaterThan(0))),
    leaveOut: Schema.Literals(["none", "odd", "thirds"]),
    answers: Schema.Literals(["false", "error"]),
    // A test may clear the global settings the setup file made, the one seed with them.
    cleared: Schema.Boolean,
  },
  ({ limit, leaveOut, answers, cleared, ...options }) =>
    Effect.gen(function* () {
      const divisor = { none: 1, odd: 2, thirds: 3 }[leaveOut];
      const input = Arbitrary.filter(Arbitrary.schema(upTo(1_000)), (n) => n % divisor === 0);
      const law = () => {
        const seen: Array<number> = [];
        const property = Effect.fnUntraced(function* (n: number) {
          seen.push(n);
          yield* Effect.yieldNow;
          if (n <= limit) return true;

          return answers === "false" ? false : yield* Effect.fail(`${n} is over ${limit}`);
        });

        return { seen, property };
      };

      const real = law();
      const expected = yield* Arbitrary.checkEffect(input, real.property, {
        ...options,
        seed: options.seed ?? SEED,
      });
      const ours = law();
      const check = Swapped.checkEffect(input, ours.property, options);
      const { result, written } = yield* hearing(cleared ? withoutSettings(check) : check);

      expect(result).toEqual(expected);
      expect(ours.seen).toEqual(real.seen);

      if (expected._tag !== "Falsified") {
        expect(written).toBe("");
        return;
      }

      reach.F2[expected.runs === 1 ? "first" : "later"]++;
      expect(only(written, /^Shrunk input: (.*)$/gm)).toBe(String(expected.initialInput));
      const replay = only(written, /^Replay: (.*)$/gm);
      if (replay === undefined) throw new Error(`no replay, or more than one, in: ${written}`);
      const again = yield* Arbitrary.checkEffect(input, law().property, { replay });
      expect(again).toMatchObject({
        initialInput: expected.initialInput,
        shrunkInput: expected.initialInput,
      });
      if (answers === "error") expect(written).toContain(`${expected.initialInput} is over`);
    }),
  { arbitrary: RUNS },
);

/** A path for a law of its own: none, or one that starts a few cases before a failing one, at a drawn depth. */
const Own = Schema.UndefinedOr(Schema.Struct({ depth: upTo(3), before: upTo(4) }));

/** `path`, with `more` added to its last number. */
const later = (path: string, more: number): string => {
  const at = path.lastIndexOf(":") + 1;

  return `${path.slice(0, at)}${Number(path.slice(at)) + more}`;
};

it.effect.prop(
  "F3: a fast-check law writes its first failing value and the path that gives it again, and still ends on the smallest one",
  {
    limit: Schema.Union([upTo(100), upTo(995)]),
    seed: Schema.UndefinedOr(Schema.Int),
    asynchronous: Schema.Boolean,
    examples: Schema.Array(Schema.Tuple([upTo(1_000), Schema.Boolean])).check(
      Schema.isMaxLength(4),
    ),
    own: Own,
  },
  ({ limit, seed, asynchronous, examples, own }) =>
    Effect.gen(function* () {
      const law = () => {
        const failing: Array<number> = [];
        const body = (n: number, skip: boolean) => {
          fc.pre(!skip);
          if (n <= limit) return;
          failing.push(n);
          throw new Error(`${n} is over ${limit}`);
        };
        const check = (more: fc.Parameters<[number, boolean]>) =>
          hearing(
            Effect.promise(async () => {
              const options: fc.Parameters<[number, boolean]> = {
                examples: examples.map(([n, skip]) => [n, skip]),
                ...(seed === undefined ? {} : { seed }),
                ...more,
              };

              return asynchronous
                ? fc.check(
                    fc.asyncProperty(fc.nat(1_000), fc.boolean(), async (n, skip) => {
                      await Promise.resolve();
                      body(n, skip);
                    }),
                    options,
                  )
                : fc.check(fc.property(fc.nat(1_000), fc.boolean(), body), options);
            }),
          );

        return { failing, check };
      };

      const scout = yield* law().check({});
      const steps = scout.result.counterexamplePath?.split(":") ?? [];
      const steady = steps.slice(0, (own?.depth ?? 0) + 1);
      const last = Number(steady.pop() ?? 0);
      const path =
        own === undefined || scout.result.counterexamplePath === null
          ? undefined
          : [...steady, Math.max(0, last - own.before)].join(":");

      const planted = law();
      const { result, written } = yield* planted.check(path === undefined ? {} : { path });

      if (!result.failed) {
        expect(written).toBe("");
        return;
      }

      expect(result.counterexample).toEqual([limit + 1, false]);
      const [first] = planted.failing;
      expect(written).toContain(`${first} is over ${limit}`);
      expect(only(written, /^Counterexample: (.*)$/gm)).toBe(`[${first},false]`);
      const printed = only(written, /^Replay: path "(\d+)"/gm);
      if (printed === undefined) throw new Error(`no path, or more than one, in: ${written}`);
      reach.F3[printed === "0" ? "first" : "later"]++;
      const again = yield* law().check({
        path: path === undefined ? printed : later(path, Number(printed)),
        endOnFailure: true,
      });
      expect(again.result.counterexample).toEqual([first, false]);
      expect(again.result.numRuns).toBe(1);
    }),
  { arbitrary: RUNS },
);

it.each(["F2", "F3"] as const)(
  "%s reach: it saw a law fail at its first run and at a later one",
  (law) => {
    expect(reach[law].first).toBeGreaterThan(0);
    expect(reach[law].later).toBeGreaterThan(0);
  },
);

const input = Arbitrary.schema(upTo(1_000));

/** Falsifies at once: seed 7, its first case. */
const REPLAY = '[0,"7",0,0,[],"ReturnedFalse"]';

const tagOf = <A>(check: Effect.Effect<Swapped.CheckResult<A, never>>) =>
  Effect.map(check, (end) => end._tag);

const endOf = <A>(check: () => fc.RunDetails<A> | Promise<fc.RunDetails<A>>) =>
  Effect.promise(async () => {
    const { failed, counterexample } = await check();

    if (!failed) return "Passed";

    return counterexample === null ? "Skipped" : "Falsified";
  });

/** The checks that have nothing to write before a search: how each one ends. */
const Quiet: Record<string, (seed: number) => Effect.Effect<string>> = {
  "an Effect law that passes: Passed": (seed) =>
    tagOf(Swapped.checkEffect(input, () => true, { seed })),
  "an Effect law with only discards: Exhausted": (seed) =>
    tagOf(
      Swapped.checkEffect(
        Arbitrary.filter(input, () => false),
        () => false,
        { seed },
      ),
    ),
  "an Effect law with a replay: Falsified": () =>
    tagOf(Swapped.checkEffect(input, () => false, { replay: REPLAY })),
  "an Effect law with no search: Falsified": (seed) =>
    tagOf(Swapped.checkEffect(input, () => false, { seed, maxShrinks: 0 })),
  "a fast-check law that passes: Passed": (seed) =>
    endOf(() =>
      fc.check(
        fc.property(fc.nat(), () => true),
        { seed },
      ),
    ),
  "a fast-check law with only skips: Skipped": (seed) =>
    endOf(() =>
      fc.check(
        fc.property(fc.nat(), () => fc.pre(false)),
        { seed },
      ),
    ),
  "an async fast-check law with only skips: Skipped": (seed) =>
    endOf(() =>
      fc.check(
        fc.asyncProperty(fc.nat(), async () => fc.pre(false)),
        { seed },
      ),
    ),
};

it.effect.prop(
  "F4: a law that passes, one with only skips, a replay and a law with no search write nothing",
  { kind: Schema.Literals(Object.keys(Quiet)), seed: Schema.Int },
  ({ kind, seed }) =>
    Effect.gen(function* () {
      const { result, written } = yield* hearing(Quiet[kind]?.(seed) ?? Effect.succeed("no check"));
      expect(`${kind.split(":")[0]}: ${result}`).toBe(kind);
      expect(written).toBe("");
    }),
  { arbitrary: RUNS },
);

/** How one error holds the next: in its cause, in a field, or among the errors it gathers. */
const Holds: Record<string, (says: string, held: unknown) => unknown> = {
  cause: (says, held) => new Error(says, { cause: held }),
  field: (says, held) => new Refused({ told: { says, held } }),
  "tagged cause": (says, held) => new Refused({ told: says, cause: held }),
  gathered: (says, held) => new AggregateError([new Error("another"), held], says),
};

/** What lies at the bottom, which need not be an error. */
const Roots: Record<string, (says: string) => unknown> = {
  error: (says) => new Error(says),
  "tagged error": (says) => new Refused({ told: says }),
  text: (says) => says,
  record: (says) => ({ code: { says } }),
};

/** How a check meets the fault. `@effect/vitest` hands a law's fault to `checkEffect` as a failed `Cause`. */
const Meets: Record<string, (fault: unknown) => Effect.Effect<boolean>> = {
  "a sync fast-check law": (fault) =>
    Effect.sync(
      () =>
        fc.check(
          fc.property(fc.nat(), () => {
            throw fault;
          }),
        ).failed,
    ),
  "an async fast-check law": (fault) =>
    Effect.promise(
      async () =>
        (
          await fc.check(
            fc.asyncProperty(fc.nat(), async () => {
              throw fault;
            }),
          )
        ).failed,
    ),
  "an Effect check that fails": (fault) => falsified(Effect.fail(fault)),
  "an Effect law that fails": (fault) => falsified(Effect.fail(Cause.fail(fault))),
  "an Effect law that dies": (fault) => falsified(Effect.fail(Cause.die(fault))),
};

const falsified = <E>(property: Effect.Effect<boolean, E>) =>
  Effect.map(
    Swapped.checkEffect(input, () => property),
    (end) => end._tag === "Falsified",
  );

it.effect.prop(
  "F5: the first failure holds every part of its error, however deep: causes, fields, gathered errors and a thrown value that is no error",
  {
    meets: Schema.Literals(Object.keys(Meets)),
    holds: Schema.Array(Schema.Literals(Object.keys(Holds))).check(Schema.isMaxLength(12)),
    root: Schema.Literals(Object.keys(Roots)),
  },
  ({ meets, holds, root }) =>
    Effect.gen(function* () {
      const fault = holds.reduce(
        (held, how, at) => Holds[how]?.(`part ${at}.`, held),
        Roots[root]?.("the root."),
      );
      const { result, written } = yield* hearing(Meets[meets]?.(fault) ?? Effect.succeed(false));

      expect(result).toBe(true);
      for (const part of ["the root.", ...holds.map((_, at) => `part ${at}.`)]) {
        expect(written).toContain(part);
      }

      // Where it was thrown, which a tagged error leaves out of its own printed form.
      if (fault instanceof Error) expect(written).toMatch(/^ +at .*FirstFailure\.test\.ts/m);
    }),
  { arbitrary: RUNS },
);

// scenario: a check that a test leaves running fails while the next test is the current one.
describe("F6 scenario: a first failure names the law that was running as its check started", () => {
  let fail = () => {};
  const failing = new Promise<false>((resolve) => {
    fail = () => resolve(false);
  });
  let started: ReadonlyArray<Promise<unknown>> = [];

  it("the law that starts both checks", () => {
    started = [
      Effect.runPromise(Swapped.checkEffect(input, () => Effect.promise(() => failing))),
      fc.check(fc.asyncProperty(fc.nat(), () => failing)),
    ];
  });

  it.effect("the next one", () =>
    Effect.gen(function* () {
      const { written } = yield* hearing(
        Effect.promise(() => {
          fail();

          return Promise.all(started);
        }),
      );
      const names = [...written.matchAll(/^First failure of (.*), before/gm)].map(
        ([, name]) => name,
      );
      expect(names).toEqual([
        expect.stringMatching(/the law that starts both checks$/),
        expect.stringMatching(/the law that starts both checks$/),
      ]);
    }),
  );
});
