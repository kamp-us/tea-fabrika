import { Cause, DateTime, Duration, Effect, Option, Pull, Schedule, Stream, type Tracer } from "effect";
import { Journal } from "../Journal.ts";
import { Restart, Stop, Supervisor } from "../Supervisor.ts";
import type { Args, Parts } from "./parts.ts";
import { type Labelled, runLife } from "./process.ts";
import type { Message } from "./step.ts";

/** A restart policy with its types erased: the public types say what it needs. */
export type Policy = Schedule.Schedule<unknown, Cause.Cause<never>, never, unknown>;

/**
 * The input of one process, pulled once, one message at a time, and read by each of its lives in turn. A life that dies holds no message the
 * next one cannot get: the one it was on is in the journal, and the rest are still in the pull. It notes when the input failed on its own,
 * since what feeds a process is not the process, and its failure restarts nothing.
 */
const share = (input: Stream.Stream<Message, unknown, unknown>) =>
  Effect.map(Stream.toPull(Stream.rechunk(input, 1)), (pull) => {
    let failed = false;

    const watched = pull.pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => {
          if (!Pull.isDoneCause(cause) && !Cause.hasInterruptsOnly(cause)) {
            failed = true;
          }
        }),
      ),
    );

    return { stream: Stream.fromPull(Effect.succeed(watched)), failed: () => failed };
  });

/**
 * What each life of a process did: how many bodies, init or step, began in it, and the span of the last one. Bodies run one at a time, and one
 * begins only once the one before it was folded, so a second body in a life means the step it ran again was confirmed.
 */
class Watch {
  started = 0;
  last: Tracer.AnySpan | undefined;
  readonly parts: Parts;

  constructor(parts: Parts) {
    const note = <A, E, R>(body: () => Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
      Effect.flatMap(Effect.option(Effect.currentSpan), (span) => {
        this.started += 1;
        this.last = Option.getOrUndefined(span);

        return body();
      });
    const { init, step } = parts;

    this.parts = {
      ...parts,
      init: init === undefined ? undefined : (given) => note(() => init(given)),
      step: step === undefined ? undefined : (message, given) => note(() => step(message, given)),
    };
  }

  /** A new life begins: nothing has begun in it yet. */
  begin(): void {
    this.started = 0;
    this.last = undefined;
  }
}

/** A defect's class, never its message: an `Error`'s name, a schema-made tagged error's tag among them, else the kind of value thrown. */
const classOf = (cause: Cause.Cause<unknown>): string => {
  const defect = cause.reasons.find(Cause.isDieReason)?.defect;

  return defect instanceof Error ? defect.name : typeof defect;
};

/** Only the defects of a Cause: what the restart policy is handed. */
const defectsOnly = (cause: Cause.Cause<unknown>): Cause.Cause<never> =>
  Cause.fromReasons(cause.reasons.filter(Cause.isDieReason));

/**
 * One supervised process, as a stream: it opens one place and pulls its input once, then lives one life after another on them. A life that
 * ends on a defect of the process starts again on the same place, once the restart policy's delay has passed, so the step that died runs again
 * first; each restart is recorded and is a span linked to the last body of the life before. When the policy runs out, the stop is recorded and
 * the stream fails with that life's Cause, unchanged. A Cause with no defect, a typed error or a stop from outside, and anything the input
 * failed with, end the stream as they would with no supervision. The policy counts again from zero once a restarted life gets past the step it
 * ran again.
 */
export const runSupervised = (
  parts: Parts,
  options: { readonly args: Args; readonly hasArgs: boolean },
  input: Stream.Stream<Message, unknown, unknown>,
  policy: Policy,
): Stream.Stream<Labelled, unknown, unknown> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const supervisor = yield* Supervisor;
      const opened = yield* Effect.flatMap(Journal, (journal) => journal.open);
      const shared = yield* share(input);
      const watch = new Watch(parts);
      let step = yield* Schedule.toStepWithMetadata(policy);
      let restarts = 0;

      const life = (): Stream.Stream<Labelled, unknown, unknown> =>
        Stream.suspend(() => {
          watch.begin();

          return runLife(watch.parts, options, opened, shared.stream);
        }).pipe(
          Stream.catchCause((cause) =>
            Cause.hasDies(cause) && !shared.failed() ? Stream.unwrap(restartAfter(cause)) : Stream.failCause(cause),
          ),
        );

      const restartAfter = (cause: Cause.Cause<unknown>) =>
        Effect.gen(function* () {
          if (watch.started >= 2) {
            step = yield* Schedule.toStepWithMetadata(policy);
            restarts = 0;
          }

          const at = yield* DateTime.now;
          const reason = { _tag: "defect", class: classOf(cause) } as const;
          const last = watch.last;

          return yield* step(defectsOnly(cause)).pipe(
            Pull.matchEffect({
              onSuccess: (meta) => {
                restarts += 1;

                return supervisor
                  .record(
                    Restart.make({
                      program: parts.name,
                      restarts,
                      reason,
                      wait: Duration.toMillis(meta.duration),
                      at,
                    }),
                  )
                  .pipe(
                    Effect.withSpan("program.restart", {
                      links: last === undefined ? [] : [{ span: last, attributes: {} }],
                      attributes: {
                        "kalfa.program.name": parts.name,
                        "kalfa.program.restarts": restarts,
                        "kalfa.program.defect": reason.class,
                      },
                    }),
                    Effect.as(life()),
                  );
              },
              onFailure: Effect.failCause,
              onDone: () =>
                supervisor
                  .record(Stop.make({ program: parts.name, restarts, reason, at }))
                  .pipe(Effect.as(Stream.failCause(cause))),
            }),
          );
        });

      return life();
    }),
  );
