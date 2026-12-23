import { type Cause, Context, Effect, Fiber, Schema } from "effect";

import type { DeliveryId, Metadata } from "../Step.ts";
import type { Ticket } from "./deferred.ts";
import type { Id, Name, Pid } from "./schemas.ts";

/** The host refuses this step for its sender. The step fails with it, its input is dropped, and the process goes on. */
export class HandoffDenied extends Schema.TaggedError<HandoffDenied>()("HandoffDenied", {}) {}
export const isDenied = Schema.is(HandoffDenied);

/** The work a refusal ends as a whole: a step, an init, or one hand-off sent again after its step. */
interface Refusable {
  refused: boolean;
  /** The job around this work ends. Nothing of the work may be saved any more, and its process waits to be closed. */
  over: boolean;
  /** Interrupt the work, from whichever fiber the refusal came. */
  stop: () => void;
}
export const Refusable = Context.Reference<Refusable | undefined>("@kalfa/program/Refusable", {
  defaultValue: () => undefined,
});

/**
 * Refuse the running work from inside a request it made. The request never answers, so nothing the program wrote around it can catch the
 * refusal or try again: the work is interrupted, and `refusable` says why. The fiber that asked is interrupted too: where the work cannot be
 * interrupted, it may be waiting for that fiber.
 */
export const deny: Effect.Effect<never> = Effect.flatMap(Refusable, (work) => {
  if (!work) return Effect.die(new HandoffDenied({}));
  work.refused = true;
  return halted(work.stop);
});
/** Stop the work, and the fiber that asks for it, which never goes on. */
export const halted = (stop: () => void) =>
  Effect.withFiber<never>((asked) => {
    stop();
    asked.interruptUnsafe();
    return Effect.interruptible(Effect.never);
  });
/** Give up the running work, from inside a request it made, once `end` has ended its job. Neither the request nor the work goes on. */
export const abandon = (end: Effect.Effect<void>): Effect.Effect<never> =>
  Effect.flatMap(Refusable, (work) =>
    // Together: work that only knows of a refusal would let its process take the next input of a job that is over.
    Effect.uninterruptible(
      Effect.tap(
        end,
        Effect.sync(() => {
          if (work) work.over = true;
        }),
      ),
    ).pipe(Effect.andThen(work ? halted(work.stop) : Effect.never)),
  );
/** Go no further in work that was refused already, or whose job ends. */
export const unlessRefused = Effect.flatMap(Refusable, (work) =>
  work?.over ? halted(work.stop) : work?.refused ? deny : Effect.void,
);
/** Refuse the work for a tool that may not run. Unlike `deny` it can be heard, so a script's runner can record what it drops. The work still fails. */
export const refuseTool = Effect.flatMap(Refusable, (work) => {
  if (work) work.refused = true;
  return Effect.fail(new HandoffDenied({}));
});

/** Run work that a host can refuse. Refused, it fails with `HandoffDenied` once it has closed, however it ended itself. Over, it never ends by itself. */
export const refusable = <A, E, R>(run: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const work: Refusable = { refused: false, over: false, stop: () => undefined };
    const fiber = yield* Effect.withFiber<A, E, R>((self) => {
      work.stop = () => self.interruptUnsafe();
      return run;
    }).pipe(Effect.provideService(Refusable, work), Effect.forkChild({ startImmediately: true }));
    const exit = yield* Fiber.await(fiber).pipe(Effect.onInterrupt(() => Fiber.interrupt(fiber)));
    if (work.over) return yield* Effect.never;
    if (work.refused) return yield* new HandoffDenied({});
    return yield* exit;
  });

export interface Waiting {
  readonly _tag: "waiting";
  readonly wake: Effect.Effect<void>;
}

/** The saved timer that woke the process, and the process's saved states then. */
interface Due {
  readonly ref: string;
  readonly states: Readonly<Record<string, Schema.Json>>;
}

interface Handoff {
  readonly id: DeliveryId;
  readonly key: string;
  readonly tool: string;
  readonly use: number;
  readonly params: Schema.Json;
  readonly token?: typeof Ticket.Type;
}

/** An installed host owns policy. An independent Program driver has no such requirement. */
export interface Guard {
  readonly timer: (origin: Effect.Effect<Metadata | "init" | undefined>) => Effect.Effect<Metadata>;
  readonly parked: Effect.Effect<void>;
  /** Save one new life before it runs anything, or refuse it once the job's end is decided. A
   * patient life waits for storage. Otherwise someone waits for this start, and a failure dies. */
  readonly begin: (pid: Pid, patient: boolean) => Effect.Effect<boolean>;
  /** What a failed write of a life's facts means. `ended`: the job's end is decided. `again`: a patient life has
   * waited for storage and can write once more. Each of the `repeats` so far doubles that wait, up to one hour.
   * `failed`: the failure stands. */
  readonly unsaved: (
    cause: Cause.Cause<unknown>,
    patient: boolean,
    repeats?: number,
  ) => Effect.Effect<"ended" | "again" | "failed">;
  readonly reply?: (message: Parameters<Guard["input"]>[0]) => Effect.Effect<boolean>;
  readonly input: (
    message: {
      id: DeliveryId;
      metadata: Metadata;
      message: Schema.Json;
      inbox?: number;
      /** Set by the process itself for its own timer, never read from a message. */
      due?: Due;
    },
    outstanding?: {
      readonly after: number;
      readonly matches: (message: Schema.Json) => boolean;
    },
  ) => Effect.Effect<
    | boolean
    /** Allowed, and the step acts for this metadata instead of the message's own: the message was sent by nobody. */
    | { metadata: Metadata }
    | { id: DeliveryId; metadata: Metadata; message: Schema.Json }
  >;
  readonly retry: (metadata: Metadata) => Effect.Effect<boolean>;
  readonly handoff: (work: Handoff, metadata?: Metadata) => Effect.Effect<boolean>;
  readonly owner: { name: Name; id: Id };
}
/** `program` is the installed program this life runs, as the host gave it, never a name a record says. */
export type GuardFor = (
  job: { name: Name; id: Id },
  parked: Effect.Effect<void>,
  program?: object,
) => Guard;
export const Guard = Context.Reference<Guard | undefined>("@kalfa/program/Guard", {
  defaultValue: () => undefined,
});
