import {
  Cause,
  Clock,
  Context,
  DateTime,
  Duration,
  Effect,
  Option,
  Pull,
  Schedule,
  Scope,
  Stream,
  type Tracer,
} from "effect";

import { Journal } from "../Journal.ts";
import { Restart, Stop, Supervisor, TakenOver } from "../Supervisor.ts";
import { isTakenOver } from "./exit.ts";
import { feedOf } from "./feed.ts";
import type { Parts } from "./parts.ts";
import { type Labelled, mintPid, runLife, type Start } from "./process.ts";
import { classOf, type Defect, type Pid } from "./schemas.ts";
import { type Hooks, rawHooks, Writer } from "./self.ts";
import type { Replacement } from "./serviceChange.ts";
import type { Message } from "./step.ts";

/**
 * A restart policy with its types erased: the public types say what it needs. Its input is the Cause a life died with, whole; that Cause holds
 * no typed error, since the run turns each one beside a defect into a defect, so the public type hands it as `Cause<never>`.
 */
export type Policy = Schedule.Schedule<unknown, Cause.Cause<unknown>, never, unknown>;

/** The in-memory interpretation of the same finite waits a registered host saves. */
export const bounded = (waits: readonly number[]): Schedule.Schedule<number> =>
  Schedule.recurs(waits.length).pipe(
    Schedule.addDelay<number, unknown>(({ attempt }) => Effect.succeed(waits[attempt - 1] ?? 0)),
  );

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
const defectClass = (cause: Cause.Cause<unknown>): string =>
  classOf(cause.reasons.find(Cause.isDieReason)?.defect);

/**
 * One supervised process, as a stream: it opens one journal under its journal key and pumps its input into one feed, then lives one life
 * after another on them, each with a new pid. A life that ends on a defect of the process starts again on the same journal, once the restart policy's delay has passed, so the step that died runs again
 * first; each restart is recorded and is a span linked to the last body of the life before. When the policy runs out, the stop is recorded and
 * the stream fails with that life's Cause, unchanged. A life whose journal was opened again elsewhere dies of `TakenOver`: that is recorded, and
 * the stream fails with its Cause unchanged, with no restart and no word to the hooks. A Cause with no defect, a typed error or a stop from outside, and anything the input
 * failed with, end the stream as they would with no supervision. The policy counts again from zero once a restarted life gets past the step it
 * ran again. A life that died tells its hooks it is down, with its defect, before the policy is asked, then what the policy answered, before
 * the policy's wait or the stop record, and each record names the process and the pid of the life that died.
 */
export const runSupervised = (
  parts: Parts,
  options: Start,
  input: Stream.Stream<Message, unknown, unknown>,
  initialPolicy: Policy,
  hooks: Hooks = rawHooks(parts.name),
  initialRestore?: Effect.Effect<unknown, never, unknown>,
): Stream.Stream<Labelled, unknown, unknown> =>
  Stream.unwrap(
    Effect.gen(function* () {
      yield* parts.prepare?.(options) ?? Effect.void;
      const supervisor = yield* Supervisor;
      const scope = yield* Effect.scope;
      let writer = yield* Writer;
      let providers = Context.empty();
      let opened = yield* Effect.flatMap(Journal, (journal) => journal.open(hooks.journal));
      const feed = yield* feedOf(input);
      hooks.feed?.(feed);
      let watch = new Watch(parts);
      let restore = initialRestore;
      let policy = initialPolicy;
      let step = yield* Schedule.toStep(policy);
      let restarts = 0;

      let first = true;
      const life = (): Stream.Stream<Labelled, unknown, unknown> =>
        Stream.unwrap(
          Effect.gen(function* () {
            const pid = yield* Effect.tap(mintPid, hooks.begin);
            watch.begin();
            let current =
              first || restore === undefined ? options : { ...options, args: yield* restore };
            first = false;

            let reopening = false;
            const drive = (
              ready: Effect.Effect<void>,
            ): Stream.Stream<Labelled, unknown, unknown> => {
              let replacement: Replacement | undefined;
              const segment = runLife(watch.parts, current, opened, feed, {
                self: { name: hooks.name, pid },
                ready,
                resume: hooks.resume,
                link: hooks.link,
                // An opaque schedule cannot transfer a spent retry to another policy.
                // Once a body has settled, the next body gets a fresh budget as usual.
                requiredPolicy: () =>
                  (restarts > 0 || hooks.spentRetry) && watch.started === 0 ? policy : undefined,
                replace: (next) => {
                  replacement = next;
                },
              }).pipe(
                Stream.provideService(Writer, writer),
                Stream.provideContext(providers),
                Stream.scoped,
              );
              // Close the old tea scope before opening the same journal under the next writer.
              return Stream.concat(
                segment,
                Stream.unwrap(
                  Effect.gen(function* () {
                    if (!replacement) return Stream.empty;
                    const next = replacement;
                    reopening = true;
                    writer = next.build;
                    providers = next.providers;
                    restore = next.restore;
                    if (next.policy !== policy) {
                      policy = next.policy;
                      step = yield* Schedule.toStep(policy);
                    }
                    current = { args: next.args, hasArgs: next.parts.args !== undefined };
                    watch = Object.assign(new Watch(next.parts), {
                      started: watch.started,
                      last: watch.last,
                    });
                    opened = yield* Effect.flatMap(Journal, (journal) =>
                      journal.open(hooks.journal),
                    ).pipe(Effect.provideService(Writer, writer), Scope.provide(scope));
                    reopening = false;
                    return drive(Effect.void);
                  }),
                ),
              );
            };
            return drive(hooks.ready(pid)).pipe(
              Stream.catchCause((cause) => {
                if (isTakenOver(cause)) {
                  return takenOver(cause, pid).pipe(Stream.provideService(Writer, writer));
                }

                if (reopening || !Cause.hasDies(cause) || feed.failed() || hooks.stopping?.()) {
                  return Stream.failCause(cause);
                }

                const reason: Defect = { _tag: "defect", class: defectClass(cause) };

                return Stream.unwrap(
                  Effect.andThen(hooks.down(pid, reason), restartAfter(cause, pid, reason)).pipe(
                    Effect.provideService(Writer, writer),
                  ),
                );
              }),
            );
          }),
        );

      /** Another place opened the journal: the takeover is recorded, and the stream fails with the Cause unchanged, with no restart. */
      const takenOver = (cause: Cause.Cause<unknown>, pid: Pid) =>
        Stream.unwrap(
          DateTime.now.pipe(
            Effect.flatMap((at) =>
              supervisor.record(
                TakenOver.make({ program: parts.name, process: hooks.name, pid, at }),
              ),
            ),
            Effect.as(Stream.failCause(cause)),
          ),
        );

      const restartAfter = (cause: Cause.Cause<unknown>, pid: Pid, reason: Defect) =>
        Effect.gen(function* () {
          if (watch.started >= 2) {
            step = yield* Schedule.toStep(policy);
            restarts = 0;
          }

          const at = yield* DateTime.now;
          const last = watch.last;

          // The policy decides with no wait, so the name leaves `down` as soon as it answers; the wait is slept after.
          return yield* step(yield* Clock.currentTimeMillis, cause).pipe(
            Pull.matchEffect({
              onSuccess: ([, wait]) => {
                restarts += 1;

                const record = supervisor
                  .record(
                    Restart.make({
                      program: parts.name,
                      process: hooks.name,
                      pid,
                      restarts,
                      reason,
                      wait: Duration.toMillis(wait),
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

                return hooks
                  .decided(pid, true)
                  .pipe(Effect.andThen(Effect.sleep(wait)), Effect.andThen(record));
              },
              onFailure: (failed) =>
                Effect.andThen(hooks.decided(pid, false), Effect.failCause(failed)),
              onDone: () =>
                hooks.decided(pid, false).pipe(
                  Effect.andThen(
                    supervisor.record(
                      Stop.make({
                        program: parts.name,
                        process: hooks.name,
                        pid,
                        restarts,
                        reason,
                        at,
                      }),
                    ),
                  ),
                  Effect.as(Stream.failCause(cause)),
                ),
            }),
          );
        });

      return life();
    }),
  );
