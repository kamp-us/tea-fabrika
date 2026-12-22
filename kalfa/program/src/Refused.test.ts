// A program that answers once can ask a provider, and ends when it is refused. Any other typed error leaves it open: the rule, what is saved, and how long a provider is asked. The programs are made up.
import { expect, expectTypeOf, it } from "@effect/vitest";
import { Context, Duration, Effect, Exit, Fiber, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import { Program, State, Tool } from "./index.ts";
import { Guard } from "./internal/guard.ts";
import { memoryText } from "./internal/journal.ts";
import { SelfKey } from "./internal/self.ts";
import { losing, stopped } from "./laws/deferred.test-support.ts";
import { between, live, pick, placeIn } from "./laws/support.test-support.ts";

const body = Schema.Struct({ n: Schema.Int });
const last = body.annotate({ final: true });
const seen = State.make("seen", { schema: Schema.Int, defaultValue: () => 0 });
const reasons = ["denied", "invalid", "unavailable"] as const;
type Fail = Effect.Effect<unknown, unknown>;

/** One program of each kind: `once` has only final events, `more` one that is not final, `none` no event. */
const events = { once: { done: last, other: last }, more: { tick: body, done: last }, none: {} };
const made = (kind: keyof typeof events, fail: (n: number) => Fail | undefined) => {
  const declaration = Program.make("asker", {
    args: {},
    outputs: { seen: Schema.Int },
    startup: { actions: [] },
    needs: [],
    inputs: { go: Schema.Int.annotate({ actions: [] }) },
    events: events[kind],
  });
  const implementation = Program.implement(declaration, {
    inputs: {
      go: (n) =>
        Effect.gen(function* () {
          yield* seen.update((sum) => sum + n);
          const failed = fail(n);
          if (failed) return yield* failed;
        }),
    },
    outputs: () =>
      Effect.gen(function* () {
        return { seen: yield* seen };
      }),
  });
  return Result.getOrThrow(Program.bind({ declaration, implementation }));
};
const saved = Schema.decodeUnknownResult(
  Schema.fromJsonString(
    Schema.Struct({
      record: Schema.Struct({
        msg: Schema.Struct({ _tag: Schema.Literal("step_ok"), value: Schema.JsonObject }),
      }),
    }),
  ),
);
const answers = (memory: ReturnType<typeof memoryText>, stream: string) =>
  Effect.promise(() => memory.read(JSON.stringify([stream, "log"]), 0)).pipe(
    Effect.map((rows) =>
      "entries" in rows
        ? rows.entries.flatMap((row) => {
            const answer = saved(row.record);
            return Result.isSuccess(answer) ? [answer.success.record.msg.value] : [];
          })
        : [],
    ),
  );
const bare = { _tag: "ended", reason: { _tag: "defect", class: "Refused" } };
const go = (n: number) => ({ _tag: "go", data: n }) as const;
class Other extends Schema.TaggedError<Other>()("Other", { secret: Schema.String }) {}
/** A program's own error that only looks like the refusal of `ask`. */
class Mine extends Schema.TaggedError<Mine>()("Refused", {
  reason: Schema.String,
  note: Schema.String,
}) {}

it.effect.prop(
  "RF1 only a refusal ends a program, and only one that answers once; any other typed error leaves every program open",
  {
    n: between(1, 99),
    kind: pick(["once", "more", "none"]),
    how: pick(["denied", "invalid", "unavailable", "other", "mine", "defect"]),
  },
  ({ n, kind, how }) =>
    Effect.gen(function* () {
      const memory = memoryText();
      const opened = yield* placeIn(memory, "journal/asker");
      const failure = {
        denied: Effect.fail(new Program.Refused({ reason: "denied" })),
        invalid: Effect.fail(new Program.Refused({ reason: "invalid" })),
        unavailable: Effect.fail(new Program.Refused({ reason: "unavailable" })),
        other: Effect.fail(new Other({ secret: "secret" })),
        mine: Effect.fail(new Mine({ reason: "denied", note: "secret" })),
        defect: Effect.die("no"),
      }[how];
      const program = made(kind, (value) => (value === n ? failure : undefined));
      const run = yield* live(program(), opened, [go(100), go(n), go(100)]);
      expect(Exit.isSuccess(run.exit)).toBe(how !== "defect");
      const ends = kind === "once" && (reasons as readonly string[]).includes(how);
      // The failed step shows nothing, keeps no write, and the message after it is taken only by a program that goes on.
      expect(run.outputs).toEqual(
        how === "defect" || ends ? [{ seen: 100 }] : [{ seen: 100 }, { seen: 200 }],
      );
      expect(run.heard).toHaveLength(how === "defect" ? 0 : 1);
      const kept = yield* answers(memory, "journal/asker");
      expect(kept[1]).toEqual(
        ends
          ? {
              writes: {},
              finish: true,
              events: [bare],
              refused: { reason: how },
            }
          : how === "defect"
            ? undefined
            : { writes: { seen: 200 } },
      );
      expect(JSON.stringify(kept)).not.toContain("secret");
      const again = yield* live(program(), opened, [go(100)]);
      if (how !== "defect") expect(again.outputs).toEqual(ends ? [] : [{ seen: 300 }]);
    }),
  { arbitrary: { runs: 40 } },
);

it.effect.prop(
  "RF2 the end and its reason are saved together: a crash on either side leaves one end, and the first saved answer stands",
  { n: between(1, 99), reason: pick(reasons), after: Schema.Boolean },
  ({ n, reason, after }) =>
    Effect.gen(function* () {
      const memory = memoryText();
      const opened = yield* placeIn(memory, "journal/asker");
      const program = made("once", () => Effect.fail(new Program.Refused({ reason })));
      yield* live(program(), stopped(opened, "step_ok", after), [go(n)]);
      expect(yield* answers(memory, "journal/asker")).toHaveLength(after ? 1 : 0);
      const next = yield* live(program(), opened, [go(n)]);
      expect(Exit.isSuccess(next.exit)).toBe(true);
      expect(next.outputs).toEqual([]);
      expect(yield* answers(memory, "journal/asker")).toEqual([
        { writes: {}, finish: true, events: [bare], refused: { reason } },
      ]);
      expect((yield* live(program(), opened, [go(n)])).outputs).toEqual([]);

      // A step that ended well, whose confirmation was lost, runs again and is refused. Its saved answer still stands.
      const lost = losing(1);
      const place = yield* placeIn(lost, "journal/asker");
      yield* live(made("once", () => undefined)(), place, [go(n)]);
      const replay = yield* live(program(), place, []);
      expect(Exit.isSuccess(replay.exit)).toBe(true);
      expect(yield* answers(lost, "journal/asker")).toEqual([{ writes: { seen: n } }]);
    }),
  { arbitrary: { runs: 20 } },
);

type Asked =
  | { readonly _tag: "found"; readonly n: number }
  | { readonly _tag: "failed"; readonly reason: (typeof reasons)[number] }
  | { readonly _tag: "unavailable" };

it.effect.prop(
  "RF3 a provider is asked again only while it is unavailable, and no longer than the limit",
  {
    seconds: between(0, 150),
    limit: between(1, 120),
    form: pick(["failed", "unavailable"]),
    end: pick(["found", "denied", "invalid"]),
  },
  ({ seconds, limit, form, end }) =>
    Effect.gen(function* () {
      const busy: Asked =
        form === "failed" ? { _tag: "failed", reason: "unavailable" } : { _tag: "unavailable" };
      const final: Asked =
        end === "found" ? { _tag: "found", n: 1 } : { _tag: "failed", reason: end };
      const at: number[] = [];
      const start = yield* Effect.clockWith((clock) => clock.currentTimeMillis);
      const asked = yield* Program.ask(() =>
        Effect.clockWith((clock) => clock.currentTimeMillis).pipe(
          Effect.map((now): Asked => {
            at.push(now - start);
            return now - start >= seconds * 1000 ? final : busy;
          }),
        ),
      ).pipe(
        Effect.provideService(Program.AskWait, Duration.seconds(limit)),
        Effect.result,
        Effect.forkChild,
      );
      for (let n = 0; n < 400 && !asked.pollUnsafe(); n++) yield* TestClock.adjust("1 second");
      const result = yield* Fiber.join(asked);
      const spent = at.at(-1)!;
      expect(spent).toBeLessThanOrEqual(limit * 1000);
      if (Result.isSuccess(result)) expect(result.success).toEqual({ _tag: "found", n: 1 });
      else expect(result.failure).toBeInstanceOf(Program.Refused);
      const reason = Result.isFailure(result) ? result.failure.reason : "found";
      if (seconds > limit) expect(reason).toBe("unavailable");
      // The last try is at the limit itself, so an answer that is there by then is never missed.
      if (seconds <= limit) expect(reason).toBe(end);
      expect(at[0]).toBe(0);
      at.slice(1).forEach((now, i) => expect(now - at[i]!).toBeLessThanOrEqual(6000));
      expect(at.filter((now) => now >= seconds * 1000).length).toBeLessThanOrEqual(1);
    }),
  { arbitrary: { runs: 40 } },
);

it.effect("RF4 with no wait a provider is asked once, and the limit is one minute by default", () =>
  Effect.gen(function* () {
    expect(Duration.toSeconds(yield* Program.AskWait)).toBe(60);
    let calls = 0;
    const once = Program.ask(() => Effect.sync((): Asked => (calls++, { _tag: "unavailable" })));
    const failed = yield* Effect.flip(
      once.pipe(Effect.provideService(Program.AskWait, Duration.zero)),
    );
    expect(failed.reason).toBe("unavailable");
    expect(calls).toBe(1);
  }),
);

// Plants: ask again without the check; keep the last reason, and an asker who lost access reads that the project is unreachable.
it.effect.prop(
  "RF6 an asker who loses access between two tries is refused as denied, and the provider hears nothing more",
  { tries: between(1, 6), known: Schema.Boolean },
  ({ tries, known }) =>
    Effect.gen(function* () {
      let calls = 0;
      let checks = 0;
      const asked = yield* Program.ask(() =>
        Effect.sync((): Asked => (calls++, { _tag: "failed", reason: "unavailable" })),
      ).pipe(
        Effect.provideService(Guard, {
          retry: () => Effect.sync(() => ++checks < tries),
        } as unknown as Guard),
        Effect.provideService(SelfKey, {
          source: known ? { identity: "ada" } : undefined,
        } as never),
        Effect.flip,
        Effect.forkChild,
      );
      yield* TestClock.adjust("50 seconds");
      expect(asked.pollUnsafe()).toBeDefined();
      expect({ ...(yield* Fiber.join(asked)) }).toMatchObject({ reason: "denied" });
      // With nobody to check, the first check already refuses.
      expect(calls).toBe(known ? tries : 1);
    }),
  { arbitrary: { runs: 20 } },
);

// `assign_ticket` asks inside a tool, so its refusal can come back from the journal. Plant: read only a refusal made in this life.
it.effect.prop(
  "RF8 a refusal a tool saved before a crash ends the program in the next life, and the provider is not asked again",
  { n: between(1, 99), reason: pick(reasons), after: Schema.Boolean },
  ({ n, reason, after }) =>
    Effect.gen(function* () {
      let calls = 0;
      const memory = memoryText();
      const opened = yield* placeIn(memory, "journal/asker");
      const lookUp = Tool.make("look_up", {
        parameters: Schema.Int,
        success: Schema.Null,
        error: Program.Refused,
        execute: () =>
          Program.ask(() => Effect.sync((): Asked => (calls++, { _tag: "failed", reason }))).pipe(
            Effect.as(null),
            Effect.provideService(Program.AskWait, Duration.zero),
          ),
      });
      const program = made("once", (value) => lookUp(value) as Fail);
      yield* live(program(), stopped(opened, "step_ok", after), [go(n)]);
      const next = yield* live(program(), opened, [go(n)]);
      expect(Exit.isSuccess(next.exit)).toBe(true);
      expect(next.outputs).toEqual([]);
      expect(calls).toBe(1);
      expect(yield* answers(memory, "journal/asker")).toEqual([
        { writes: {}, finish: true, events: [bare], refused: { reason } },
      ]);
    }),
  { arbitrary: { runs: 20 } },
);

// The line decision 0005 draws. RF1 holds its other half: a program that fails with a typed error of its own stays open.
// Plant: end the program inside `ask`, whatever it does with the refusal, and it takes no second message.
it.effect.prop(
  "RF7 a program that catches the refusal of `ask` has decided otherwise: it keeps its writes and goes on",
  { n: between(1, 99), reason: pick(reasons) },
  ({ n, reason }) =>
    Effect.gen(function* () {
      const opened = yield* placeIn(memoryText(), "journal/asker");
      const refused = Program.ask(() => Effect.succeed<Asked>({ _tag: "failed", reason })).pipe(
        Effect.provideService(Program.AskWait, Duration.zero),
      );
      const caught = made("once", () =>
        Effect.asVoid(Effect.catchTag(refused, "Refused", () => Effect.void)),
      );
      const run = yield* live(caught(), opened, [go(n), go(n)]);
      expect(run.outputs).toEqual([{ seen: n }, { seen: 2 * n }]);
      expect(run.heard).toEqual([]);
      // Without the catch, the same call ends the same program at its first message.
      const place = yield* placeIn(memoryText(), "journal/asker");
      const ended = yield* live(made("once", () => refused)(), place, [go(n), go(n)]);
      expect(ended.outputs).toEqual([]);
      expect(ended.heard).toHaveLength(1);
    }),
  { arbitrary: { runs: 20 } },
);

it("RF5 type: a refusal left in the answer does not fit the program's results, and `ask` takes it out", () => {
  class Host extends Context.Service<Host, { readonly call: Effect.Effect<Asked> }>()("test/H") {}
  const asked = Effect.flatMap(Host, (host) => Program.ask(() => host.call));
  expectTypeOf(asked).toEqualTypeOf<
    Effect.Effect<{ readonly _tag: "found"; readonly n: number }, Program.Refused, Host>
  >();
  const bareCall = Effect.flatMap(Host, (host) => host.call);
  const take = (_asked: Effect.Effect<{ readonly _tag: "found" }, unknown, Host>) => undefined;
  take(asked);
  // @ts-expect-error The refusal is still one of the answers.
  take(bareCall);
});
