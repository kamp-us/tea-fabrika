import {
  Cause,
  Clock,
  type Context,
  DateTime,
  Duration,
  Effect,
  Option,
  Pull,
  Schedule,
  Schema,
  Scope,
  Stream,
  type Tracer,
} from "effect";

import { Journal } from "../Journal.ts";
import { Restart, Stop, Supervisor, TakenOver } from "../Supervisor.ts";
import { isTakenOver } from "./exit.ts";
import { Policy as SavedPolicy, type LocalDecision } from "./facts.ts";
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

const finite = Symbol();
export type Restart = Schedule.Schedule<number> & { readonly [finite]: true };
const policies = new WeakMap<object, readonly number[]>();
const decodeWaits = Schema.decodeUnknownSync(SavedPolicy.fields.waits);

/** One delay in milliseconds per automatic restart of a local service. */
export const restartAfter = (waits: readonly number[]): Restart => {
  const saved = Object.freeze([...decodeWaits(waits)]);
  const schedule = Object.assign(bounded(saved), { [finite]: true as const });
  policies.set(schedule, saved);
  return schedule;
};
export const isRestart = (value: unknown): value is Restart =>
  typeof value === "object" && value !== null && policies.has(value);
export const waitsOf = (policy: Policy | undefined) => policy && policies.get(policy);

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
 * Runs a stream with exactly the context `f` makes, and closes its scope with that too. `Stream.updateContext` would add it to the one around
 * the stream.
 */
const within =
  (f: Replacement["goesOnWith"]) =>
  (
    stream: Stream.Stream<Labelled, unknown, unknown>,
  ): Stream.Stream<Labelled, unknown, unknown> => {
    // The stream's own type says it needs what it needs, and `f` cannot name it.
    const inside = Effect.updateContext(
      f as (life: Context.Context<never>) => Context.Context<unknown>,
    ) as <A, E>(effect: Effect.Effect<A, E, unknown>) => Effect.Effect<A, E, unknown>;
    const pulled = Effect.gen(function* () {
      const scope = yield* Scope.fork(yield* Effect.scope);
      const pull = yield* Stream.toPull(stream).pipe(Scope.provide(scope));
      return Effect.onError(pull, (cause) => Scope.close(scope, Pull.doneExitFromCause(cause)));
    });
    return Stream.fromPull(Effect.map(inside(pulled), inside));
  };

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
      const local = hooks.local;
      let pending = local?.remaining?.pending?.decision;
      const scope = yield* Effect.scope;
      let writer = yield* Writer;
      let goesOnWith: Replacement["goesOnWith"] = (life) => life;
      let opened = yield* Effect.flatMap(Journal, (journal) => journal.open(hooks.journal));
      hooks.opened?.(opened);
      if (pending && local) yield* local.resume(pending);
      const feed = yield* feedOf(input);
      hooks.feed?.(feed);
      let watch = new Watch(parts);
      let restore = initialRestore;
      let policy = initialPolicy;
      let restarts = local?.remaining?.used ?? 0;
      let unknown = local?.remaining?.unknown ?? false;
      let spent = hooks.spent ?? false;
      const waits = () => (unknown || spent ? [] : (local?.waits.slice(restarts) ?? []));
      let step = yield* Schedule.toStep(local || spent ? bounded(waits()) : policy);
      let legacy = local?.start.waits === undefined;

      const commit = Effect.fnUntraced(function* (
        pid: Pid,
        reason: Defect,
        at: number,
        wait?: number,
      ) {
        if (!local?.established()) return;
        const fields = {
          id: local.start.id,
          version: local.version,
          restarts,
          at,
          ...(legacy && !unknown ? { waits: local.waits } : {}),
        };
        const decision: LocalDecision =
          wait === undefined
            ? { ...fields, _tag: "stop" }
            : { ...fields, _tag: "restart", next: yield* mintPid, due: at + wait };
        yield* local.save(pid, reason, decision);
        legacy = false;
        if (decision._tag === "restart") pending = decision;
      });

      let first = true;
      // Whether the program itself is at fault in any death since its restarts were last counted from zero.
      let own = false;
      // A life that met an outage while it booted. It boots again and is no new restart.
      let same = hooks.next;
      const life = (
        restarted: Effect.Effect<void> = Effect.void,
      ): Stream.Stream<Labelled, unknown, unknown> =>
        Stream.unwrap(
          Effect.gen(function* () {
            const pid = same ?? pending?.next ?? (yield* mintPid);
            same = undefined;
            pending = undefined;
            // The version that runs writes that this life began and why. One the host refused is no restart.
            yield* Effect.andThen(hooks.begin(pid), restarted).pipe(
              Effect.provideService(Writer, writer),
            );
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
                entered: hooks.entered,
                resume: hooks.resume,
                broke: hooks.broke,
                checkOwner: local !== undefined,
                link: hooks.link,
                // A version change cannot refill the allowance of an unsettled retry.
                spentRetry: () => (restarts > 0 || unknown || spent) && watch.started === 0,
                replace: (next) => {
                  replacement = next;
                },
              }).pipe(Stream.provideService(Writer, writer), within(goesOnWith), Stream.scoped);
              // Close the old tea scope before opening the same journal under the next writer.
              return Stream.concat(
                segment,
                Stream.unwrap(
                  Effect.gen(function* () {
                    if (!replacement) return Stream.empty;
                    const next = replacement;
                    reopening = true;
                    writer = next.build;
                    goesOnWith = next.goesOnWith;
                    restore = next.restore;
                    restarts = 0;
                    own = false;
                    unknown = false;
                    spent = false;
                    legacy = false;
                    policy = next.policy;
                    step = yield* Schedule.toStep(policy);
                    current = { args: next.args, hasArgs: next.parts.args !== undefined };
                    watch = Object.assign(new Watch(next.parts), {
                      started: watch.started,
                      last: watch.last,
                    });
                    opened = yield* Effect.flatMap(Journal, (journal) =>
                      journal.open(hooks.journal),
                    ).pipe(Effect.provideService(Writer, writer), Scope.provide(scope));
                    hooks.opened?.(opened);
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

                // The switch is saved, so no life of the version before it may follow.
                if (reopening || !Cause.hasDies(cause) || feed.failed())
                  return Stream.failCause(cause);
                const reason: Defect = { _tag: "defect", class: defectClass(cause) };
                return Stream.unwrap(
                  Effect.gen(function* () {
                    if (
                      yield* hooks.again?.(pid, cause, watch.started > 0) ?? Effect.succeed(false)
                    ) {
                      same = pid;
                      return life();
                    }
                    if (hooks.stopping?.(cause)) return Stream.failCause(cause);
                    yield* hooks.down(pid, reason);
                    return yield* restartAfter(cause, pid, reason);
                  }).pipe(Effect.provideService(Writer, writer)),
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
            step = yield* Schedule.toStep(local ? bounded(local.waits) : policy);
            unknown = false;
            spent = false;
            restarts = 0;
            own = false;
          }
          own ||= !hooks.spared?.(cause);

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
                  );

                return commit(
                  pid,
                  reason,
                  DateTime.toEpochMillis(at),
                  Duration.toMillis(wait),
                ).pipe(
                  Effect.andThen(hooks.decided(pid, true)),
                  Effect.andThen(
                    Effect.suspend(() =>
                      pending && local ? local.resume(pending) : Effect.sleep(wait),
                    ),
                  ),
                  Effect.as(life(record)),
                );
              },
              onFailure: (failed) =>
                Effect.andThen(hooks.decided(pid, false), Effect.failCause(failed)),
              onDone: () => {
                // The restart stays owed, so the next open runs it.
                if (!own) return Effect.as(hooks.decided(pid, true), Stream.failCause(cause));
                return commit(pid, reason, DateTime.toEpochMillis(at)).pipe(
                  Effect.andThen(hooks.decided(pid, false)),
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
                );
              },
            }),
          );
        });

      return life();
    }),
  );
