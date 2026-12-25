/** One small program with a door for each way a step can go wrong. Each door is opened by one input. */
import { Effect, Schedule, Schema } from "effect";

import type { Kernel } from "./kit.ts";

export class Bad extends Schema.TaggedError<Bad>()("Bad", { n: Schema.Int }) {}
/** A test turns this off to stand for the code after it was mended. */
export const fault = { on: true, everyStep: false, runs: 0 };
const half = () => (fault.on ? 0.5 : 1);

export const doors = ({ Command, Program, State, Step }: Kernel) => {
  const Doors = Program.make("doors", {
    inputs: {
      ok: {},
      die: {},
      wait: {},
      badEvent: {},
      badState: {},
      badReply: {},
      badError: {},
      goodError: {},
      big: {},
      trip: {},
      tripWrite: {},
      ask: { mode: Schema.String },
      put: { n: Schema.Int },
    },
    replies: { ok: Schema.Int, badReply: Schema.Int },
    events: { counted: { n: Schema.Int }, text: { text: Schema.String } },
    views: { count: Schema.Int, boom: Schema.Int },
    error: Bad,
  });
  const DoorsLive = Doors.toLayer(
    Effect.gen(function* () {
      const count = yield* State.make("count", { schema: Schema.Int, defaultValue: () => 0 });
      const seen = yield* State.make("seen", {
        schema: Schema.Int,
        defaultValue: () => 0,
        reversible: false,
      });
      const bump = State.updateAndGet(count, (n) => n + 1);
      yield* Doors.view("count", State.get(count));
      yield* Doors.view("boom", Effect.die(new Error("a view with a bug")));
      yield* Step.after("guard", (step) =>
        step.name === "trip" && fault.on
          ? Effect.die(new Error("a watcher with a bug"))
          : step.name === "tripWrite"
            ? State.set(seen, half())
            : Effect.void,
      );
      const job = yield* Command.make("job", {
        payload: { mode: Schema.String },
        success: Schema.Int,
        retry: Schedule.recurs(0),
        run: ({ mode }) => Effect.sync(() => (fault.runs++, mode === "unfitAnswer" ? half() : 1)),
        onSuccess: (value, { mode }) =>
          mode === "onSuccessDies" && fault.on
            ? Effect.die(new Error("onSuccess with a bug"))
            : mode === "onSuccessBadWrite"
              ? State.set(count, half() === 1 ? 100 : 0.5)
              : State.update(count, (n) => n + value),
      });
      return Doors.of({
        ok: () => (fault.everyStep ? Effect.die(new Error("a bug in every step")) : bump),
        die: () => Effect.andThen(bump, fault.on ? Effect.die(new Error("a bug")) : Effect.void),
        wait: () => Effect.andThen(bump, fault.on ? Effect.sleep("10 millis") : Effect.void),
        badEvent: () => Effect.andThen(bump, Doors.emit("counted", { n: half() })),
        badState: () => Effect.andThen(Doors.emit("counted", { n: 1 }), State.set(count, half())),
        badReply: () => Effect.as(bump, half()),
        badError: () => Effect.andThen(bump, Effect.fail(new Bad({ n: half() }))),
        goodError: () => Effect.andThen(bump, Effect.fail(new Bad({ n: 1 }))),
        big: () => Effect.andThen(bump, Doors.emit("text", { text: "x".repeat(20_000) })),
        trip: () => Effect.asVoid(bump),
        tripWrite: () => Effect.asVoid(bump),
        ask: ({ mode }) => Command.request(job, { mode }),
        put: () => Effect.asVoid(bump),
      });
    }),
  );
  return { Doors, DoorsLive };
};
