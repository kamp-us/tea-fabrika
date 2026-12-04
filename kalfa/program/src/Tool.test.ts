// U3 to U8, U10 to U12 and U16 to U18: a tool's key, its saved answer, its span, and where it can run, through the package's public entry points. They run in
// memory on every pull request, on the memory journal; the outside side is a fake service with the Ledger's resend rule (laws/support.ts).
import { createHash } from "node:crypto";
import { expect, it } from "@effect/vitest";
import { Arbitrary, Cause, Context, Effect, Exit, Layer, Predicate, Schema, Stream } from "effect";
import { Journal, Program, Tool } from "./index.ts";
import { between, cut, defectOf, live, pick, SEED, tracing } from "./laws/support.ts";
import {
  answeredLines,
  firstOutcomes,
  givenAt,
  gotBy,
  Job,
  jobId,
  keyAt,
  makeDesk,
  makeFar,
  runOf,
  toolDraws,
  toolLives,
  type Use,
} from "./laws/tools.ts";
import { step } from "./ProgramTest.ts";

/** A fresh place on the memory journal. */
const place = Effect.flatMap(Layer.build(Journal.layerMemory), (context) => Context.get(context, Journal).open);

/** The key the plan's rule gives use `n` of delivery `d`: the Ledger's child id of `tool-<n>`, hashed past 255 characters. */
const ruled = (n: number, delivery: string): string => {
  const plain = `tool-${n}:${delivery}`;

  return plain.length <= 255
    ? plain
    : `tool-${n}.h:${createHash("sha256").update(delivery, "utf8").digest("base64url")}`;
};

const LETTERS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_.:-"];

/** A text of the letters a delivery id may hold, `minimum` to `maximum` long. */
const letters = (minimum: number, maximum: number): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(pick(LETTERS), { minLength: minimum, maxLength: maximum }).pipe(
    Arbitrary.map((drawn) => drawn.join("")),
  );

/** A delivery id (y): 1 to 255 of the allowed letters, one in five 249 or longer, so the hashed form is reached. */
const deliveryIds: Arbitrary.Arbitrary<string> = Arbitrary.all({
  long: pick([false, false, false, false, true]),
  short: letters(1, 248),
  tail: letters(249, 255),
}).pipe(Arbitrary.map((drawn) => (drawn.long ? drawn.tail : drawn.short)));

/** Two delivery ids that share their first 250 characters and differ after (z). */
const sharedPrefix: Arbitrary.Arbitrary<readonly [string, string]> = Arbitrary.all({
  prefix: letters(250, 250),
  rest: letters(0, 4),
}).pipe(Arbitrary.map((drawn) => [`${drawn.prefix}a${drawn.rest}`, `${drawn.prefix}b${drawn.rest}`] as const));

/** Whether a span was stopped from outside: it never ended, or it ended with an interrupt alone. */
const stopped = (span: ReturnType<ReturnType<typeof tracing>["spans"]>[number]): boolean =>
  span.exit === undefined || (Exit.isFailure(span.exit) && Cause.hasInterruptsOnly(span.exit.cause));

/** A span's key, as a law reads it: `key` when it holds one, and also when it was stopped before its key was made; else what it holds. */
const keyOrCut = (span: ReturnType<ReturnType<typeof tracing>["spans"]>[number]): unknown => {
  const key = span.attributes.get("kalfa.program.key");

  return typeof key === "string" || (key === undefined && stopped(span)) ? "key" : key;
};

/** The spans of the tools in one life's trace. */
const toolSpans = (made: ReturnType<typeof tracing>) =>
  made.spans().filter((span) => span.name === "Count" || span.name === "Stamp");

// U3. Plant: save a defect as an answer, and (x) is red, the rerun gets no second run; mint a new key on each run, and (x) is red, two entries.
it.effect.prop(
  "U3 property: a defect saves nothing: when a use's `execute` wrote outside and then died on its first run, the process ends with that defect, and the step's next run runs that `execute` again with the same key, which the outside keeps as one entry, and goes on to the end",
  { draw: toolDraws, at: between(0, 3) },
  ({ draw, at }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const dieAt = at % draw.uses.length;
        const { desk, far, drawn, last } = yield* toolLives(
          yield* place,
          // Not side by side: a use that dies beside another interrupts it, and an interrupted use rightly runs again.
          { ...draw, cut: draw.uses.length, again: 0, side: false },
          { dieAt },
        );
        const key = keyAt(far, drawn.k.id, dieAt);

        expect(key, "the dying use reached execute").toBeDefined();
        expect(key === undefined ? undefined : far.ran.get(key), "its execute ran again").toBe(2);
        expect(
          [...far.ran.entries()].filter(([found, runs]) => found !== key && runs !== 1),
          "every other execute ran once",
        ).toEqual([]);
        expect(far.entries.size, "one entry per use: the second run was a resend").toBe(
          [...drawn.first, drawn.k, ...drawn.next].reduce((sum, job) => sum + job.uses.length, 0),
        );
        expect(far.conflicts, "with the same body").toBe(0);
        expect(gotBy(desk, drawn.k.id).at(-1), "the step's last run got every use's answer").toEqual(
          firstOutcomes(far, drawn.k),
        );
        expect(Exit.isSuccess(last.exit), "the last life ends well").toBe(true);
      }),
    ),
  { arbitrary: { runs: 100, seed: SEED } },
);

// U18. Plant: save a typed error that came with an interrupt (drop the interrupt from the guard), and this is red, the rerun gets the saved
// `Busy` and `execute` runs once.
it.effect.prop(
  "U18 property: a typed error that comes with an interrupt saves nothing: when a use's `execute` wrote outside and then failed with Busy and an interrupt on its first run, and the step was cut after its uses, the log holds no answer for that use, and the step's next run runs that `execute` again with the same key, which the outside keeps as one entry, and gets its Busy",
  { draw: toolDraws, at: between(0, 3) },
  ({ draw, at }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const interruptAt = at % draw.uses.length;
        const { desk, far, drawn, last, kept } = yield* toolLives(
          yield* place,
          { ...draw, cut: draw.uses.length, again: 0, side: false },
          { interruptAt },
        );
        const key = keyAt(far, drawn.k.id, interruptAt);

        expect(key, "the use reached execute").toBeDefined();
        expect(kept[0]?.has(interruptAt + 1), "the log kept no answer for that use").toBe(false);
        expect(key === undefined ? undefined : far.ran.get(key), "its execute ran again").toBe(2);
        expect(
          [...far.ran.entries()].filter(([found, runs]) => found !== key && runs !== 1),
          "every other execute ran once",
        ).toEqual([]);
        expect(far.entries.size, "one entry per use: the second run was a resend").toBe(
          [...drawn.first, drawn.k, ...drawn.next].reduce((sum, job) => sum + job.uses.length, 0),
        );
        expect(far.conflicts, "with the same body").toBe(0);
        expect(gotBy(desk, drawn.k.id).at(-1), "the step's last run got every use's answer, Busy at that use").toEqual(
          firstOutcomes(far, drawn.k),
        );
        expect(firstOutcomes(far, drawn.k)[interruptAt]?._tag, "which is a typed error").toBe("busy");
        expect(Exit.isSuccess(last.exit), "the last life ends well").toBe(true);
      }),
    ),
  { arbitrary: { runs: 100, seed: SEED } },
);

// U16. Plant: save `params: null`, and this is red; save another name for the tool, and this is red.
it.effect.prop(
  "U16 property: a saved answer names its tool and holds its parameters: for every drawn run with cuts, the log holds one answer line per use, and each names the tool its use ran and holds `Schema.toCodecJson(parameters)` of what that use was given",
  { draw: toolDraws },
  ({ draw }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const opened = yield* place;
        const { drawn } = yield* toolLives(opened, draw);
        const jobs = [...drawn.first, drawn.k, ...drawn.next];
        const lines = yield* answeredLines(opened);

        expect(
          lines.map((line) => [line.id, line.use, line.tool, line.params]),
          "each line names its use's tool and holds the JSON form of what it was given",
        ).toEqual(
          lines.map((line) => {
            const job = jobs.find((found) => jobId(found.id) === line.id);
            const given = job === undefined ? undefined : givenAt(job, line.use - 1);

            return [line.id, line.use, given?.tool, given?.params];
          }),
        );
        expect(new Set(lines.map((line) => `${line.id}/${line.use}`)).size, "one line per use").toBe(lines.length);
        expect(lines.length, "every use answered").toBe(jobs.reduce((sum, job) => sum + job.uses.length, 0));
      }),
    ),
  { arbitrary: { runs: 100, seed: SEED } },
);

/** A drawn value a `Strict` use is given: a whole number, or one in four a half, which its parameters cannot encode. */
const strictValues = Arbitrary.array(
  Arbitrary.all({ whole: between(-9, 9), half: pick([false, false, false, true]) }).pipe(
    Arbitrary.map((drawn) => (drawn.half ? drawn.whole + 0.5 : drawn.whole)),
  ),
  { minLength: 1, maxLength: 5 },
);

const Values = Schema.TaggedStruct("values", { values: Schema.Array(Schema.Finite) });

// U17. Plant: skip encoding the parameters before `execute`, and this is red, `execute` runs with the half.
it.effect.prop(
  "U17 property: parameters that cannot be encoded are a defect before any outside work: for drawn uses of a tool whose parameters take whole numbers, a step that gives one a half ends with a defect at that use, its `execute` never runs, and the uses before it ran once each; with only whole numbers the step ends well",
  { values: strictValues },
  ({ values }) =>
    Effect.gen(function* () {
      const ran: Array<number> = [];
      const Strict = Tool.make("Strict", {
        parameters: Schema.Struct({ value: Schema.Int }),
        success: Schema.Int,
        execute: ({ value }) =>
          Effect.sync(() => {
            ran.push(value);

            return value;
          }),
      });
      const strict = Program.make("strict").pipe(
        Program.inputs(Values, function* (message) {
          for (const value of message.values) {
            yield* Strict({ value });
          }
        }),
      );
      const bad = values.findIndex((value) => !Number.isInteger(value));
      const after = yield* step(strict, Values.make({ values }));

      if (bad === -1) {
        expect(Exit.isSuccess(after.exit), "only whole numbers: the step ends well").toBe(true);
        expect(ran, "and each execute ran once").toEqual(values);

        return;
      }

      expect(
        Exit.isFailure(after.exit) && Cause.hasDies(after.exit.cause) && !Cause.hasFails(after.exit.cause),
        "a half: the step ends with a defect",
      ).toBe(true);
      expect(ran, "execute never ran for it, and the uses before it ran once").toEqual(values.slice(0, bad));
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

// U4. Plant: make the key from a new UUID, and (t) is red; cut a long key at 255 instead of hashing it, and (z) is red, two ids give one key;
// make the key from tea's number for the delivery, and every run is red, it is not the delivery id.
it.effect.prop(
  "U4 property: the key is the same for the same use and differs for another: with drawn delivery ids, two of them sharing their first 250 characters, and a cut inside the last job, the key at use n of delivery d is the same in every life and every run; keys differ across (d, n) pairs; and it is `tool-<n>:<d>` when that fits 255 characters, else `tool-<n>.h:` and the 43 base64url characters of SHA-256 over d",
  { draw: toolDraws, ids: Arbitrary.array(deliveryIds, { minLength: 0, maxLength: 3 }), pair: sharedPrefix },
  ({ draw, ids, pair }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const named = [...new Set([...ids, ...pair])];
        const before = named.slice(0, -1).map((_id, index) => draw.later[index % draw.later.length] ?? []);
        const lives = [tracing(), tracing(), tracing()];
        const { drawn } = yield* toolLives(
          yield* place,
          { ...draw, before, uses: draw.uses, later: [[]] },
          {
            ids: (job) => Program.DeliveryId.make(named[job.id] ?? `job-${job.id}`),
            traced: lives,
          },
        );
        const seen = new Map<string, Set<string>>();

        for (const life of lives) {
          const spans = life.spans();

          for (const parent of spans.filter((span) => span.name === "program.step")) {
            const delivery = String(parent.attributes.get("kalfa.program.delivery"));

            toolSpans(life)
              .filter((span) => span.parent === parent.spanId)
              .forEach((span, index) => {
                const at = `${delivery}/${index + 1}`;
                const keys = seen.get(at) ?? new Set<string>();
                const key = span.attributes.get("kalfa.program.key");

                // A use stopped before its key was made has none; every other span names its key.
                if (key !== undefined || !stopped(span)) {
                  keys.add(String(key));
                }

                seen.set(at, keys);
              });
          }
        }

        const jobs = [...drawn.first, drawn.k];

        expect(
          [...seen.values()].filter((keys) => keys.size !== 1),
          "each (d, n) has one key in every life and run",
        ).toEqual([]);
        expect(
          [...seen.entries()].flatMap(([at, keys]) => {
            const want = ruled(Number(at.slice(at.lastIndexOf("/") + 1)), at.slice(0, at.lastIndexOf("/")));

            return [...keys].filter((key) => key !== want).map((key) => [at, key, want]);
          }),
          "each key follows the rule",
        ).toEqual([]);
        expect(new Set([...seen.values()].map((keys) => [...keys][0])).size, "keys differ across (d, n)").toBe(
          seen.size,
        );
        expect(seen.size, "every use of every job made a span").toBe(
          jobs.reduce((sum, job) => sum + job.uses.length, 0),
        );
      }),
    ),
  { arbitrary: { runs: 200, seed: SEED } },
);

// U5. Plant: hash to base64 with `+` and `/`, and (z) is red; import the Ledger, and P1 is red.
it.effect.prop(
  "U5 property: the key is a Ledger entry id as it is: for drawn delivery ids, long ones and ones sharing a prefix among them, every key a tool's `execute` gets is 1 to 255 letters, digits, `-`, `_`, `.` and `:`, and decodes with `Tool.Key`",
  { ids: Arbitrary.array(deliveryIds, { minLength: 1, maxLength: 3 }), pair: sharedPrefix },
  ({ ids, pair }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const desk = yield* makeDesk;
        const far = yield* makeFar;
        const named = [...new Set([...ids, ...pair])];
        const uses: ReadonlyArray<Use> = [
          { tool: "count", value: 1, busy: false, dieOnce: false },
          { tool: "stamp", value: 0, busy: false, dieOnce: false },
        ];
        const jobs = named.map((_id, index) => Job.make({ id: index, uses, side: false }));

        yield* live(
          runOf(desk, far),
          yield* place,
          jobs.map((job) => Program.deliver(job, { id: Program.DeliveryId.make(named[job.id] ?? "") })),
        );

        const keys = [...far.keys.values()];

        expect(keys.length, "every use got a key").toBe(jobs.length * uses.length);
        expect(
          keys.filter((key) => !/^[A-Za-z0-9_.:-]{1,255}$/u.test(key)),
          "every key is an entry id",
        ).toEqual([]);
        expect(
          keys.filter((key) => !Schema.is(Tool.Key)(key)),
          "and decodes with Tool.Key",
        ).toEqual([]);
      }),
    ),
  { arbitrary: { runs: 200, seed: SEED } },
);

// U6. Plant: put the run's number in the key, and (t) or (x) is red, two entries for one use.
it.effect.prop(
  "U6 property: a tool that writes under its key gets a resend: on an outside with the Ledger's rule, every drawn run with cuts, a use that dies once among them, leaves exactly one entry per tool use and no conflict",
  { draw: toolDraws, at: between(0, 3), dies: pick([false, true]) },
  ({ draw, at, dies }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const dieAt = dies ? at % draw.uses.length : undefined;
        const { far, drawn } = yield* toolLives(
          yield* place,
          dies ? { ...draw, cut: draw.uses.length, again: 0 } : draw,
          { dieAt },
        );

        expect(far.entries.size, "one entry per use").toBe(
          [...drawn.first, drawn.k, ...drawn.next].reduce((sum, job) => sum + job.uses.length, 0),
        );
        expect(far.conflicts, "no key sent with two bodies").toBe(0);
      }),
    ),
  { arbitrary: { runs: 100, seed: SEED } },
);

class Comment extends Schema.Class<Comment, { readonly brand: unique symbol }>("Comment")({ id: Schema.Int }) {}

class ThreadLocked extends Schema.TaggedError<ThreadLocked, { readonly brand: unique symbol }>()("ThreadLocked", {
  thread: Schema.String,
}) {}

class Conversation extends Context.Service<
  Conversation,
  { readonly post: (thread: string, text: string, key: Tool.Key) => Effect.Effect<Comment, ThreadLocked> }
>()("test/Conversation") {}

const PostReply = Tool.make("PostReply", {
  parameters: Schema.Struct({ thread: Schema.String, text: Schema.String }),
  success: Comment,
  error: ThreadLocked,
  execute: ({ thread, text }, key) =>
    Effect.flatMap(Effect.service(Conversation), (found) => found.post(thread, text, key)),
});

const Ask = Schema.TaggedStruct("ask", { thread: Schema.String, text: Schema.String });

/** What the body saw: its delivery id, by run. */
const seenIds: Array<string> = [];

const helper = Program.make("helper").pipe(
  Program.inputs(Ask, function* (ask) {
    seenIds.push((yield* Program.Step).id);
    yield* PostReply({ thread: ask.thread, text: `on it: ${ask.text}` });
  }),
);

/** A fake conversation that keeps each post with its key. */
const fake = () => {
  const posts: Array<{ readonly thread: string; readonly text: string; readonly key: string }> = [];

  return {
    posts,
    service: Conversation.of({
      post: (thread, text, key) =>
        Effect.sync(() => {
          posts.push({ thread, text, key });

          return new Comment({ id: posts.length });
        }),
    }),
  };
};

// U7. Plant: require a handler layer beside the service, and this is red; export `toLayer`, and P2 is red.
it.effect(
  "U7 scenario: a test fakes a tool by providing the service its `execute` requires: one step alone posts once with key `tool-1:<the step's id>`, a full run takes the same fake, and a tool has no `toLayer`",
  () =>
    // scenario: one fixed program; the point is the requirement, which no generated input changes.
    Effect.gen(function* () {
      const alone = fake();

      seenIds.length = 0;

      const after = yield* step(helper, Ask.make({ thread: "t1", text: "hi" })).pipe(
        Effect.provideService(Conversation, alone.service),
      );

      expect(Exit.isSuccess(after.exit), "the step ended well").toBe(true);
      expect(alone.posts, "post ran once, with the key of the step's delivery").toEqual([
        { thread: "t1", text: "on it: hi", key: `tool-1:${seenIds[0]}` },
      ]);

      const full = fake();
      const shown = yield* Stream.make(Program.deliver(Ask.make({ thread: "t2", text: "yo" }), { id: jobId(7) })).pipe(
        helper(),
        Stream.runCollect,
        Effect.provide(Journal.layerMemory),
        Effect.provideService(Conversation, full.service),
      );

      expect(shown, "the full run shows nothing").toEqual([]);
      expect(full.posts, "and posted once with its key").toEqual([
        { thread: "t2", text: "on it: yo", key: "tool-1:job-7" },
      ]);
      expect("toLayer" in PostReply, "no toLayer").toBe(false);
    }),
);

// U8. Plant: name the span `program.tool`, and this is red; start the span outside the step's context, and the parent is wrong; set `saved` on
// every use, and the first life is red.
it.effect.prop(
  "U8 property: each tool use makes a span named for the tool, in its step's span: for every drawn run with cuts, each use's span is named with the tool's name, is a child of a `program.step` span of its life, and carries the program, the tool, the step's delivery id and the key; the uses a step's run got back from its journal say `kalfa.program.saved` true and no other does; no span holds a parameter or an answer",
  { draw: toolDraws },
  ({ draw }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const lives = [tracing(), tracing(), tracing()];
        const { far, drawn, kept } = yield* toolLives(yield* place, draw, { traced: lives });
        const allowed = [
          "kalfa.program.name",
          "kalfa.program.tool",
          "kalfa.program.delivery",
          "kalfa.program.key",
          "kalfa.program.saved",
        ];
        // The uses of step k that life L gets back: the ones the log held after life L - 1, by index.
        const savedBy = (life: number) =>
          new Set([...(life === 1 ? [] : (kept[life - 2] ?? []))].map((use) => use - 1));
        const runs = drawn.j2 === undefined ? 2 : 3;

        lives.slice(0, runs).forEach((life, lifeIndex) => {
          const spans = life.spans();
          const steps = new Map(
            spans.filter((span) => span.name === "program.step").map((span) => [span.spanId, span]),
          );

          for (const parent of steps.values()) {
            const delivery = String(parent.attributes.get("kalfa.program.delivery"));
            const mine = toolSpans(life).filter((span) => span.parent === parent.spanId);
            const saved = delivery === jobId(drawn.k.id) ? savedBy(lifeIndex + 1) : new Set<number>();

            expect(
              mine.map((span) => [
                span.attributes.get("kalfa.program.name"),
                span.attributes.get("kalfa.program.tool"),
                span.attributes.get("kalfa.program.delivery"),
                keyOrCut(span),
                span.attributes.get("kalfa.program.saved"),
              ]),
              `life ${lifeIndex + 1}, ${delivery}: each use's span`,
            ).toEqual(
              mine.map((span, index) => ["using", span.name, delivery, "key", saved.has(index) ? true : undefined]),
            );
          }

          expect(
            toolSpans(life).filter((span) => span.parent === undefined || !steps.has(span.parent)),
            `life ${lifeIndex + 1}: every tool span is in a step span`,
          ).toEqual([]);
          expect(
            toolSpans(life).flatMap((span) => [...span.attributes.keys()].filter((key) => !allowed.includes(key))),
            `life ${lifeIndex + 1}: no parameter or answer on a span`,
          ).toEqual([]);
        });

        const most = new Map<string, number>();

        for (const life of lives) {
          for (const parent of life.spans().filter((span) => span.name === "program.step")) {
            const delivery = String(parent.attributes.get("kalfa.program.delivery"));
            const count = toolSpans(life).filter((span) => span.parent === parent.spanId).length;

            most.set(delivery, Math.max(most.get(delivery) ?? 0, count));
          }
        }

        expect(
          [...drawn.first, drawn.k, ...drawn.next].map((job) => most.get(jobId(job.id)) ?? 0),
          "the run that ended each step made one span per use",
        ).toEqual([...drawn.first, drawn.k, ...drawn.next].map((job) => job.uses.length));
        expect(far.conflicts, "no key sent with two bodies").toBe(0);
      }),
    ),
  { arbitrary: { runs: 100, seed: SEED } },
);

/** A tool with no requirement and no error, so an output may yield it and the code compiles. */
const Plain = Tool.make("Plain", { parameters: Schema.Struct({}), execute: () => Effect.void });

const Poke = Schema.TaggedStruct("poke", {});

/** Whether an exit is the defect of a tool used outside a step. */
const outside = (exit: Exit.Exit<unknown, unknown>, name: string): boolean =>
  Exit.isFailure(exit) && !Cause.hasFails(exit.cause) && defectMessage(exit) === `tool ${name} was used outside a step`;

// U10. Plant: give init a step's tool uses, and the init case is red.
it.effect(
  "U10 scenario: a tool used outside a step dies: in an init the start ends with the defect `tool Plain was used outside a step`; in an output and in plain code the same",
  () =>
    // scenario: the three places a tool can be yielded outside a step; no generated input adds one.
    Effect.gen(function* () {
      const inInit = Program.make("opening").pipe(
        Program.init(function* () {
          yield* Plain({});
        }),
        Program.inputs(Poke, function* () {}),
      );
      const inOutput = Program.make("showing").pipe(
        Program.inputs(Poke, function* () {}),
        Program.outputs(Schema.Struct({}), function* () {
          yield* Plain({});

          return {};
        }),
      );
      const run = (made: (input: Stream.Stream<typeof Poke.Type>) => Stream.Stream<unknown, unknown, Journal>) =>
        Stream.make(Poke.make({})).pipe(made, Stream.runDrain, Effect.provide(Journal.layerMemory), Effect.exit);

      expect(outside(yield* run(inInit()), "Plain"), "in an init").toBe(true);
      expect(outside(yield* run(inOutput()), "Plain"), "in an output").toBe(true);
      expect(outside(yield* Effect.exit(Plain({})), "Plain"), "in plain code").toBe(true);
    }),
);

/** A drawn run whose job k uses `Count` only, every use a success, cut after at least one answer. */
const swapDraws = Arbitrary.all({ draw: toolDraws, at: between(0, 3) }).pipe(
  Arbitrary.map(({ draw, at }) => {
    const uses = draw.uses.map((use): Use => ({ ...use, tool: "count", busy: false }));
    const cut = Math.max(1, Math.min(draw.cut, uses.length));

    return { draw: { ...draw, uses, cut, again: 0, side: false }, index: at % cut };
  }),
);

/** Life 1 cut inside job k after `cut` answers; life 2 runs the program as the second life declares it, swapping one saved use. */
const swapped = (draw: Parameters<typeof toolLives>[1], index: number, to: "stamp" | "text") =>
  Effect.gen(function* () {
    const opened = yield* place;
    const desk = yield* makeDesk;
    const far = yield* makeFar;
    const run = runOf(desk, far);
    const k = Job.make({ id: 0, uses: draw.uses, side: false });

    desk.cuts.set("0/1", draw.cut);

    yield* cut(run, desk, opened, [Program.deliver(k, { id: jobId(0) })]);

    const ranBefore = new Map(far.ran);

    desk.swaps.set(0, { index, to });

    const second = yield* live(run, opened, []);

    return { desk, far, k, second, ranBefore };
  });

/** The message of a defect a life ended with, when it is an `Error`. */
const defectMessage = (exit: Exit.Exit<unknown, unknown>): string | undefined => {
  const defect = defectOf(exit);

  return Predicate.isError(defect) ? defect.message : undefined;
};

// U11. Plant: skip the name check, and (m) is red: `Stamp` decodes `Count`'s answer, or runs.
it.effect.prop(
  "U11 property: a rerun that uses another tool at a saved use is a defect: when life 2's program uses `Stamp` where life 1's used `Count` at a use that answered, the process ends with `program using: step job-0 used tool Stamp where its first run used Count`, the uses before it get their saved answers, and neither tool's `execute` runs at that use",
  { drawn: swapDraws },
  ({ drawn }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { desk, far, k, second, ranBefore } = yield* swapped(drawn.draw, drawn.index, "stamp");

        expect(defectMessage(second.exit), "the defect").toBe(
          `program using: step job-0 used tool Stamp where its first run used Count`,
        );
        expect(gotBy(desk, 0)[1], "the uses before it got their saved answers").toEqual(
          firstOutcomes(far, k).slice(0, drawn.index),
        );
        expect(far.ran, "no execute ran in life 2").toEqual(ranBefore);
      }),
    ),
  { arbitrary: { runs: 100, seed: SEED } },
);

// U12. Plant: decode every saved answer when the step starts, and (s) is red, the uses before it get nothing; return the saved JSON as it is,
// and (s) is red, no defect.
it.effect.prop(
  "U12 property: a saved answer that no longer fits is a defect at its use: when life 2's `Count` declares a text success over a saved number, life 2 starts, the uses before that one get their saved answers, and that use ends the process with a defect whose cause is the schema's issue, its `execute` not run",
  { drawn: swapDraws },
  ({ drawn }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { desk, far, k, second, ranBefore } = yield* swapped(drawn.draw, drawn.index, "text");

        expect(Predicate.isTagged(defectOf(second.exit), "SchemaError"), "the defect is the schema's issue").toBe(true);
        expect(gotBy(desk, 0)[1], "the uses before it got their saved answers").toEqual(
          firstOutcomes(far, k).slice(0, drawn.index),
        );
        expect(far.ran, "no execute ran in life 2").toEqual(ranBefore);
      }),
    ),
  { arbitrary: { runs: 100, seed: SEED } },
);
