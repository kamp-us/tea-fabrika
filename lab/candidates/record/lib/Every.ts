/**
 * Takes a step every so often, over restarts too. It is a library: its timer is a command whose outside work is to
 * sleep, so the wait is kept, and the kernel has no clock.
 */
import { Clock, Duration, Effect, Schema } from "effect";
import { Command, type Program } from "../program/index.ts";
import { State, Step } from "../state/index.ts";

/** A wait that is longer than the interval means that the clock was set back. Then it is over. */
const sleepUntil = (at: number, every: number): Effect.Effect<void> =>
  Effect.flatMap(Clock.currentTimeMillis, (now) =>
    now >= at || at - now > every ? Effect.void : Effect.andThen(Effect.sleep(Math.min(at - now, 86_400_000)), Effect.suspend(() => sleepUntil(at, every))),
  );

/**
 * `step` runs at the first start and then each time the interval has passed. Time that passed while the process was
 * down is one step, not many. Outside work in it is a command, like anywhere.
 */
export const make = <const Name extends string, Said extends Program.Said<{ readonly _tag: string }>, R>(
  name: Name,
  interval: Duration.Input,
  step: Effect.Effect<Said, never, R>,
) => {
  const due = State.make(`Every/${name}`, { schema: Schema.Finite }).annotate(State.ForwardOnly, true);
  const every = Duration.toMillis(Duration.fromInputUnsafe(interval));
  const timer = Command.make(`Every/${name}`, {
    payload: { at: Schema.Finite },
    success: Schema.Void,
    mode: "concurrent",
    run: ({ at }) => sleepUntil(at, every),
    onSuccess: (_, { at }) =>
      Effect.gen(function* () {
        // A wait that was replaced by a shorter one says nothing.
        if ((yield* State.get(due)) !== at) return [] as const;
        yield* wait((yield* Step.info).at + every);
        return yield* step;
      }),
  });
  const wait = (at: number): Effect.Effect<void, never, State.Write<`Every/${Name}`> | Command.Request<`Every/${Name}`>> =>
    Effect.andThen(State.set(due, at), Command.request(timer, { at }));
  const start = Effect.gen(function* () {
    const { at: now } = yield* Step.info;
    const at = yield* State.get(due);
    const waits = (yield* Command.waiting(timer)).some((each) => each.at === at);
    if (at === undefined || !waits || at > now + every) yield* wait(at === undefined ? now : Math.min(at, now + every));
    return [] as const;
  });
  return { states: [due] as const, commands: [timer] as const, start };
};
