import { Clock, Context, DateTime, Duration, Effect, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import type { Listed } from "../Program.ts";
import { Metadata } from "../Step.ts";
import * as Tool from "../Tool.ts";
import { Guard } from "./guard.ts";
import { Ref } from "./schemas.ts";
import { SelfKey } from "./self.ts";
import { type StepBuffer, timerBufferIn } from "./step.ts";
import { UsesKey } from "./tool.ts";

/** The message a timer sends its process: the timer's ref, and the point it was set for, never the time it fired. */
export const Timeout = Schema.TaggedStruct("timeout", { ref: Ref, at: Schema.DateTimeUtc });

export type Timeout = typeof Timeout.Type;

/** The span a timer was started in, by its ids, so the step that handles its timeout links to it, in this life or a later one. */
export const Link = Schema.Struct({ traceId: Schema.String, spanId: Schema.String });

export type Link = typeof Link.Type;

/**
 * A timer's ref as the machine keeps it: checked, never decoded, as its delivery ids are. A timer's ref is the process's one `Ref`, a random
 * UUID with a Ledger entry id's shape, the kind a monitor answers too, so a timeout's delivery id can name it.
 */
export const KeptRef = Schema.declare(Schema.is(Ref));

/** A timer as its process keeps it: its ref, its point in epoch millis by the app's `Clock`, and the span it was started in. */
export const Timer = Schema.Struct({
  ref: KeptRef,
  at: Schema.Finite,
  link: Schema.optionalKey(Link),
  metadata: Schema.optionalKey(Metadata),
});

export type Timer = typeof Timer.Type;

/** What a step or an init did to the timers, net of itself: the timers it started and kept, and the refs it canceled. */
export const Changes = Schema.Struct({
  started: Schema.Array(Timer),
  canceled: Schema.Array(KeptRef),
});

export type Changes = typeof Changes.Type;

/** What a start asks, as its use keeps it: a length in millis, or a point in epoch millis. */
const When = Schema.Union([
  Schema.TaggedStruct("after", { millis: Schema.Finite }),
  Schema.TaggedStruct("at", { at: Schema.Finite }),
]);

type When = typeof When.Type;

/** What a start answers, as its use keeps it: the new timer's ref and point. */
const Started = Schema.Struct({ ref: Ref, at: Schema.Finite });

type Started = typeof Started.Type;

/**
 * What a start asks for, checked: a `DateTime` is a point; anything else is a length, which must be finite and not negative, as OTP's
 * `badarg`. `NaN` reads as no length at all, so it is refused before Effect's `Duration` makes it zero.
 */
const whenOf = (when: DateTime.DateTime | Duration.Input): Effect.Effect<When> => {
  if (DateTime.isDateTime(when)) {
    return Effect.succeed({ _tag: "at", at: DateTime.toEpochMillis(when) });
  }

  const millis = Number.isNaN(when)
    ? Number.NaN
    : Option.match(Duration.fromInput(when), {
        onNone: () => Number.NaN,
        onSome: Duration.toMillis,
      });

  return Number.isFinite(millis) && millis >= 0
    ? Effect.succeed({ _tag: "after", millis })
    : Effect.die(new Error("a timer's length must be finite and not negative"));
};

/** A new timer from what a start asks, by the `Clock` now: a new ref, minted from the platform's crypto as a pid is. */
const mintTimer = (when: When): Effect.Effect<Started> =>
  Effect.map(Clock.currentTimeMillis, (now) => ({
    ref: Ref.make(SecureRandom.uuidV4Unsafe()),
    at: when._tag === "at" ? when.at : now + when.millis,
  }));

/** A start inside a step: a tool the core declares, so its ref and its point are kept on the journal, and a step run again gets both back. */
const startTool = Tool.make("program.startTimer", {
  parameters: When,
  success: Started,
  execute: mintTimer,
});

/** The buffer of the step or init a call runs in, or a defect: outputs and plain code have no timers. */
const bufferOf = (context: Context.Context<never>): Effect.Effect<StepBuffer> => {
  const buffer = timerBufferIn(context);

  return buffer === undefined
    ? Effect.die(new Error("a timer was set outside a step or an init"))
    : Effect.succeed(buffer);
};

/**
 * Sets a timer on the step's own process. In a step it is a use, whose answer is kept at once; in an init, which has no uses, it is minted at
 * the call and kept only with the init's writes. Either way the timer joins the process's timers when the body ends well.
 */
export const startTimer = (
  when: DateTime.DateTime | Duration.Input,
): Effect.Effect<Ref, never, Listed<Timeout>> =>
  Effect.contextWith((context: Context.Context<never>) =>
    Effect.gen(function* () {
      const buffer = yield* bufferOf(context);
      const asked = yield* whenOf(when);
      const started =
        Context.getOrUndefined(context, UsesKey) === undefined
          ? yield* mintTimer(asked).pipe(
              Effect.withSpan("program.startTimer", {
                attributes: { "kalfa.program.name": buffer.program },
              }),
            )
          : yield* startTool(asked);

      const guard = Context.getOrUndefined(context, Guard);
      const metadata = guard
        ? buffer.body === "init"
          ? yield* guard.timer(Effect.succeed("init"))
          : Context.getOrUndefined(context, SelfKey)?.source
        : undefined;
      buffer.start(metadata ? { ...started, metadata } : started);

      return started.ref;
    }),
  );

/** Ends one of the process's own timers when the body ends well. A ref that is not there changes nothing. */
export const cancelTimer = (ref: Ref): Effect.Effect<void, never, Listed<Timeout>> =>
  Effect.contextWith((context: Context.Context<never>) =>
    Effect.flatMap(bufferOf(context), (buffer) =>
      Effect.sync(() => buffer.cancel(ref)).pipe(
        Effect.withSpan("program.cancelTimer", {
          attributes: { "kalfa.program.name": buffer.program },
        }),
      ),
    ),
  );

/** A process's timers, earliest first, ties in start order: the Model keeps them in start order, and the sort is stable. */
const byPoint = (timers: ReadonlyArray<Timer>): ReadonlyArray<Timer> =>
  timers.toSorted((a, b) => a.at - b.at);

/** The timers due at `now`, earliest first, ties in start order. */
export const due = (timers: ReadonlyArray<Timer>, now: number): ReadonlyArray<Timer> =>
  byPoint(timers).filter((timer) => timer.at <= now);

/** The earliest timer's point, if any. */
export const earliest = (timers: ReadonlyArray<Timer>): Option.Option<number> =>
  Option.map(Option.fromNullishOr(byPoint(timers)[0]), (timer) => timer.at);

/** The timers after a body's changes: the canceled ones out, then the started ones in, in start order. */
export const applied = (timers: ReadonlyArray<Timer>, changes: Changes): ReadonlyArray<Timer> => [
  ...timers.filter((timer) => !changes.canceled.includes(timer.ref)),
  ...changes.started,
];

/** The message a due timer sends, made from what the Model keeps. */
export const timeoutOf = (timer: Timer): Timeout =>
  Timeout.make({ ref: timer.ref, at: DateTime.makeUnsafe(timer.at) });
