import { Cause, DateTime, Duration, Effect, Option, Pull, Schedule, Stream, type Tracer } from "effect";
import { Journal } from "../Journal.ts";
import { Restart, Stop, Supervisor, TakenOver } from "../Supervisor.ts";
import { isTakenOver } from "./exit.ts";
import type { Args, Parts } from "./parts.ts";
import { type Labelled, mintPid, runLife } from "./process.ts";
import { classOf, type Defect, type Pid } from "./schemas.ts";
import { type Hooks, rawHooks } from "./self.ts";
import type { Message } from "./step.ts";

/**
 * A restart policy with its types erased: the public types say what it needs. Its input is the Cause a life died with, whole; that Cause holds
 * no typed error, since the run turns each one beside a defect into a defect, so the public type hands it as `Cause<never>`.
 */
export type Policy = Schedule.Schedule<unknown, Cause.Cause<unknown>, never, unknown>;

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
          if (!Pull.isDoneCause(cause)) {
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

/** A defect's class, never its message. */
const defectClass = (cause: Cause.Cause<unknown>): string => classOf(cause.reasons.find(Cause.isDieReason)?.defect);

/**
 * One supervised process, as a stream: it opens one journal under its journal key and pulls its input once, then lives one life after another
 * on them, each with a new pid. A life that
 * ends on a defect of the process starts again on the same journal, once the restart policy's delay has passed, so the step that died runs again
 * first; each restart is recorded and is a span linked to the last body of the life before. When the policy runs out, the stop is recorded and
 * the stream fails with that life's Cause, unchanged. A life whose journal was opened again elsewhere dies of `TakenOver`: that is recorded, and
 * the stream fails with its Cause unchanged, with no restart and no word to the hooks. A Cause with no defect, a typed error or a stop from outside, and anything the input
 * failed with, end the stream as they would with no supervision. The policy counts again from zero once a restarted life gets past the step it
 * ran again. A life that died with a restart still possible tells its hooks a restart is owed, with its defect, before the policy's wait, and
 * each record names the process and the pid of the life that died.
 */
export const runSupervised = (
  parts: Parts,
  options: { readonly args: Args; readonly hasArgs: boolean },
  input: Stream.Stream<Message, unknown, unknown>,
  policy: Policy,
  hooks: Hooks = rawHooks(parts.name),
): Stream.Stream<Labelled, unknown, unknown> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const supervisor = yield* Supervisor;
      const opened = yield* Effect.flatMap(Journal, (journal) => journal.open(hooks.journal));
      const shared = yield* share(input);
      const watch = new Watch(parts);
      let step = yield* Schedule.toStepWithMetadata(policy);
      let restarts = 0;

      const life = (): Stream.Stream<Labelled, unknown, unknown> =>
        Stream.unwrap(
          Effect.map(Effect.tap(mintPid, hooks.begin), (pid) => {
            watch.begin();

            return runLife(watch.parts, options, opened, shared.stream, {
              self: { name: hooks.name, pid },
              ready: hooks.ready(pid),
              link: hooks.link,
            }).pipe(
              Stream.catchCause((cause) => {
                if (isTakenOver(cause)) {
                  return takenOver(cause, pid);
                }

                if (!Cause.hasDies(cause) || shared.failed()) {
                  return Stream.failCause(cause);
                }

                const reason: Defect = { _tag: "defect", class: defectClass(cause) };

                return Stream.unwrap(Effect.andThen(hooks.restarting(pid, reason), restartAfter(cause, pid, reason)));
              }),
            );
          }),
        );

      /** Another place opened the journal: the takeover is recorded, and the stream fails with the Cause unchanged, with no restart. */
      const takenOver = (cause: Cause.Cause<unknown>, pid: Pid) =>
        Stream.unwrap(
          DateTime.now.pipe(
            Effect.flatMap((at) =>
              supervisor.record(TakenOver.make({ program: parts.name, process: hooks.name, pid, at })),
            ),
            Effect.as(Stream.failCause(cause)),
          ),
        );

      const restartAfter = (cause: Cause.Cause<unknown>, pid: Pid, reason: Defect) =>
        Effect.gen(function* () {
          if (watch.started >= 2) {
            step = yield* Schedule.toStepWithMetadata(policy);
            restarts = 0;
          }

          const at = yield* DateTime.now;
          const last = watch.last;

          return yield* step(cause).pipe(
            Pull.matchEffect({
              onSuccess: (meta) => {
                restarts += 1;

                return supervisor
                  .record(
                    Restart.make({
                      program: parts.name,
                      process: hooks.name,
                      pid,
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
                  .record(Stop.make({ program: parts.name, process: hooks.name, pid, restarts, reason, at }))
                  .pipe(Effect.as(Stream.failCause(cause))),
            }),
          );
        });

      return life();
    }),
  );
