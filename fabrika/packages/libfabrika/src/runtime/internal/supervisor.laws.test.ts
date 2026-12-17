// P34c slice 2, fabrika/. One saved recovery journal: the `supervisor` machine owns it whole (0037, 0046).
// Laws J1, J3, J8, J10, J11 and J13 of the approved plan, on the real `init` and reducer. The walk
// they fold, with its test and generator contract, is in `supervisor.walk.test-support.ts`.
import { applyCell } from "@demlik/tea";
import { propertyTrace } from "@demlik/tea/pbt";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as fc from "fast-check";
import { expectTypeOf } from "vitest";

import { A, ExitReason, fcErrorClass, from } from "../../processes/Process.test-support.ts";
import {
  invalidReasons,
  legacyReasonExamples,
  legacyReasons,
  overlongReasons,
} from "../../processes/RestartReason.test-support.ts";
import { syncTest } from "../../Testing.ts";
import { NewDown, Policy, RESTART, Supervision, SupervisorMsg, supervisor } from "./supervisor.ts";
import {
  BUILD,
  ctx,
  FOREIGN,
  type Msg,
  NAME,
  PROGRAM,
  pid,
  policies,
  policy,
  reasonFor,
  receiptFor,
  step,
  Tag,
  tapes,
  walk,
} from "./supervisor.walk.test-support.ts";

const SEED = 119120;

const RUNS = 100;

type Model = Supervision;

type Journal = Model["journal"];

const valid = (model: unknown): boolean => Schema.is(Supervision)(model);

const roundTrip = (model: Model): Schema.Json =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(
    JSON.stringify(Schema.encodeSync(Supervision)(model)),
  );

/** JSON text with sorted keys: a decoded copy may order its fields differently. */
const canon = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    Predicate.isObject(v)
      ? Rec.fromEntries(
          Arr.sort(
            Rec.toEntries(v),
            Order.mapInput(Order.String, ([key]: readonly [string, unknown]) => key),
          ),
        )
      : v,
  );

const decodes = (raw: unknown): boolean =>
  Result.isSuccess(Schema.decodeUnknownResult(Supervision)(raw));

/** The smallest time at or after `t` with room in the window, by the fold's own search. */
const roomAt = (restarts: ReadonlyArray<number>, t: number, p: Policy): number => {
  const candidates = Arr.sort(
    Arr.filter([t, ...Arr.map(restarts, (r) => r + p.periodMs + 1)], (c) => c >= t),
    Order.Number,
  );

  return (
    Option.getOrUndefined(
      Arr.findFirst(
        candidates,
        (c) => Arr.filter(restarts, (r) => r >= c - p.periodMs).length + 1 <= p.intensity,
      ),
    ) ?? t
  );
};

describe("R1 fresh supervisor reasons", () => {
  it("a new down admits exactly the crash phases, not restart", () => {
    expect(RESTART).toBe("restart");
    expectTypeOf<Parameters<typeof NewDown.make>[0]["reason"]>().toEqualTypeOf<
      "step" | "saved_letter" | "interrupted"
    >();
    fc.assert(
      fc.property(legacyReasons, overlongReasons, (legacy, overlong) => {
        const fields = { process: A, crashes: 1, until: 0 };
        const decode = Schema.decodeUnknownSync(NewDown);
        for (const reason of ["step", "saved_letter", "interrupted"] as const) {
          expect(decode({ ...fields, reason })).toEqual(NewDown.make({ ...fields, reason }));
        }
        for (const reason of [legacy, "restart", ...invalidReasons(overlong)]) {
          expect(() => decode(reason === undefined ? fields : { ...fields, reason })).toThrow();
        }
      }),
      {
        seed: SEED,
        numRuns: RUNS,
        examples: legacyReasonExamples.map((reason) => [reason, "x".repeat(258)]),
      },
    );
  });

  it("both manual routes and each crash phase keep their own word through the brake and due", () => {
    const msg = SupervisorMsg.cases;
    fc.assert(
      fc.property(
        fc.nat({ max: 100_000 }),
        fc.string({ minLength: 1, maxLength: 64 }),
        (at, build) => {
          const initial = supervisor.init(null, { ...ctx(), at, build })[0];
          const send = (s: Supervision, message: SupervisorMsg) =>
            applyCell(supervisor, s, message)[0];
          const exited = { process: A, at, program: PROGRAM };
          const crash = (s: Supervision, restarts: ReadonlyArray<number>) =>
            send(s, msg.exit_written.make({ ...exited, restarts }));
          const fromCall = from();
          for (const live of [true, false]) {
            const asked = send(
              initial,
              msg.restart_requested.make({
                id: "manual",
                build,
                live,
                process: A,
                program: PROGRAM,
                from: fromCall,
              }),
            );
            const ready = live ? crash(asked, []) : asked;
            expect(ready.journal).toMatchObject({
              _tag: "waiting_start",
              request: { reason: "restart" },
            });
          }
          for (const [phase, reason] of [
            ["fresh", "step"],
            ["saved", "saved_letter"],
            ["interrupted", "interrupted"],
          ] as const) {
            const letter = "letter";
            const exit = ExitReason.cases.crashed.make({ phase: reason, error: "TypeError" });
            let state = initial;
            if (phase === "interrupted") {
              state = send(
                state,
                msg.interrupted.make({
                  process: A,
                  letter,
                  build,
                  reason: exit,
                  from: fromCall,
                  at,
                }),
              );
            } else {
              state = send(state, msg.begin.make({ process: A, letter, build, phase, at }));
              if (phase === "fresh") {
                state = send(state, msg.admitted.make({ seq: 1, receipt: receiptFor(letter, A) }));
              }
              state = send(
                state,
                msg.threw.make({ seq: 1, error: "TypeError", reason: exit, from: fromCall }),
              );
            }
            expect(crash(state, []).journal).toMatchObject({
              _tag: "waiting_start",
              request: { reason },
            });
            const down = crash(
              state,
              Array.from({ length: policy.intensity }, () => at),
            );
            const until = at + policy.periodMs + 1;
            expect(down.journal).toMatchObject({
              _tag: "writing_down",
              recovery: { reason, until },
            });
            const waiting = send(down, msg.down_written.make({ process: A }));
            const due = send(
              waiting,
              msg.due.make({ at: until, program: PROGRAM, from: fromCall }),
            );
            expect(due.journal).toMatchObject({ _tag: "waiting_start", request: { reason } });
          }
        },
      ),
      { seed: SEED, numRuns: RUNS },
    );
  });
});

describe("P34c slice 2: one saved recovery journal", () => {
  // p80, kept from P34: a refused policy never changes the caller's bytes; the default decodes.
  it("p80: rejected settings leave the caller's bytes alone, for generated invalid policies", () => {
    const invalid = fc.oneof(
      fc.constantFrom(0, 33, 1.5).map((maxDeliveries) => ({ ...policy, maxDeliveries })),
      fc.integer({ max: 0 }).map((periodMs) => ({ ...policy, periodMs })),
      fc
        .integer({ min: 801, max: 5000 })
        .map((minMs) => ({ ...policy, backoff: { ...policy.backoff, minMs } })),
      fc.integer({ max: 0 }).map((minMs) => ({ ...policy, backoff: { ...policy.backoff, minMs } })),
      fc
        .integer({ max: 0 })
        .map((resetAfterMs) => ({ ...policy, backoff: { ...policy.backoff, resetAfterMs } })),
      fc.integer({ min: 1, max: 2 }).map((intensity) => ({ ...policy, intensity })),
      fc.integer({ min: 1, max: 1500 }).map((periodMs) => ({ ...policy, periodMs })),
    );

    fc.assert(
      fc.property(invalid, (candidate) => {
        const bytes = JSON.stringify(candidate);
        expect(() => Schema.decodeUnknownSync(Policy)(candidate)).toThrow();
        expect(JSON.stringify(candidate)).toBe(bytes);
      }),
      {
        seed: SEED,
        numRuns: RUNS,
        // pinned: P34's list refused a zero first wait; a zero backoff would restart in a hot loop.
        examples: [[{ ...policy, backoff: { ...policy.backoff, minMs: 0 } }]],
      },
    );
    expect(Schema.decodeUnknownSync(Policy)(policy)).toEqual(policy);
  });

  // J1. Every reached and saved journal is legal; a mutation of a reached state is refused.
  // Plant: admit a dead state without its terminal receipt, or a checkpoint without its predecessor.
  it("J1: every reached journal decodes; a reached state with a broken tag, payload or identity is refused", () => {
    const seen = new Set<string>();
    fc.assert(
      fc.property(policies, tapes, fc.nat(), (p, tape, pick) => {
        const reached: Array<Model> = [];

        const w = walk(p, tape, (_before, _move, after) => {
          expect(valid(after), `reached ${after.journal._tag}`).toBe(true);
          expect(decodes(roundTrip(after))).toBe(true);

          for (const field of ["pending", "attempt", "recovery", "restart"]) {
            expect(after, "the journal is the only control field").not.toHaveProperty(field);
          }

          reached.push(after);
        });

        for (const tag of w.reached) {
          seen.add(tag);
        }

        // Every reached state is mutated, so the rare ones (dead work, a checkpoint) are too.
        for (const target of reached) {
          if ("origin" in target.journal) {
            seen.add(`${target.journal.origin._tag} ${target.journal._tag}`);
          }

          for (const value of mutations(roundTrip(target), pick)) {
            expect(decodes(value), `mutated ${target.journal._tag} must be refused`).toBe(false);
          }
        }
      }),
      { seed: SEED, numRuns: RUNS },
    );

    for (const tag of [
      "stepping",
      "writing_dead",
      "writing_exit",
      "writing_down",
      "waiting_recovery",
      "waiting_start",
      "checkpointing",
      "crash writing_exit",
      "crash writing_down",
      "crash waiting_recovery",
      "crash waiting_start",
      "crash checkpointing",
      "manual waiting_start",
    ]) {
      expect(seen.has(tag), `the fold reaches ${tag}`).toBe(true);
    }
  });

  // J3. One captured attempt makes at most one observation and one delivery charge, however many
  // times its failure is reported (the Activity marker and the saved attempt both say stepping).
  // Plant: count Activity and the saved attempt separately.
  it("J3: one attempt, one observation and one charge; a repeated report of it changes nothing", () => {
    const seen = new Set<string>();
    fc.assert(
      fc.property(policies, tapes, (p, tape) => {
        const w = walk(p, tape, (before, move, after, w) => {
          expect(after.observations, "observations match the captured attempts").toHaveLength(
            w.observations,
          );

          for (const [letter, errors] of w.errors) {
            const receipt = Option.getOrUndefined(
              Arr.findFirst(after.receipts, (r) => r.letter === letter),
            );
            expect(receipt?.errors, `letter ${letter}'s classes`).toEqual(errors);
            expect(receipt?.tries).toBe(errors.length);
          }

          // p80: a fresh throw at its letter's limit writes dead for that exact failure, and only then.
          if (
            (move.name === "threw" || move.name === "check_threw") &&
            (before.journal._tag === "stepping" || before.journal._tag === "checking") &&
            before.journal.attempt.phase === "fresh"
          ) {
            const attempt = before.journal.attempt;
            const tries = w.errors.get(attempt.letter)?.length ?? 0;
            const terminal = tries >= (w.limit ?? p.maxDeliveries);
            const receipt = Option.getOrUndefined(
              Arr.findFirst(after.receipts, (r) => r.letter === attempt.letter),
            );
            expect(receipt?.result ?? null).toEqual(
              terminal ? { _tag: "refused", reason: "dead" } : null,
            );
            expect(receipt?.process).toBe(attempt.process);
            expect(after.journal).toMatchObject(
              terminal
                ? {
                    _tag: "writing_dead",
                    failure: {
                      _tag: "fresh",
                      process: attempt.process,
                      letter: attempt.letter,
                      build: attempt.build,
                      seq: attempt.seq,
                      error: move.msg.error,
                    },
                  }
                : { _tag: "writing_exit", process: attempt.process, origin: { _tag: "crash" } },
            );
          }

          // A second report of a captured attempt, from either source, is a no-op.
          if (
            (before.journal._tag === "stepping" || before.journal._tag === "checking") &&
            after.journal._tag !== "stepping" &&
            after.journal._tag !== "checking" &&
            move.name !== "finished"
          ) {
            const seq = before.journal.attempt.seq;

            const again = step(after, {
              ...Tag.cases.interrupted.make({}),
              process: before.journal.attempt.process,
              letter: before.journal.attempt.letter,
              build: before.journal.attempt.build,
              reason: ExitReason.cases.crashed.make({ phase: "interrupted" }),
              from: from(),
              at: w.at,
            });

            const threw = step(after, {
              ...Tag.cases.threw.make({}),
              seq,
              error: "TypeError",
              reason: reasonFor("fresh", "TypeError"),
              from: from(),
            });

            expect(again).toEqual(after);
            expect(threw).toEqual(after);
            const observation = Option.getOrUndefined(
              Arr.findFirst(after.observations, (o) => o.seq === seq),
            );
            expect(observation, "the journal's identity wins over the marker's").toMatchObject({
              letter: before.journal.attempt.letter,
              process: before.journal.attempt.process,
            });
          }
        });

        for (const tag of w.reached) {
          seen.add(tag);
        }
      }),
      { seed: SEED, numRuns: RUNS },
    );
    expect(
      seen.has("threw") && seen.has("interrupted_attempt") && seen.has("interrupted_activity"),
    ).toBe(true);
  });

  // J8 / p80. Backoff, brake, deadline and healthy reset are what they were before the journal.
  // Plant: start before the deadline, omit the counted window edge, or reset crashes early.
  it("J8: every wait is its backoff, down only at the brake, never a start before the deadline, reset only when healthy", () => {
    const seen = new Set<string>();
    fc.assert(
      fc.property(policies, tapes, (p, tape) => {
        const w = walk(p, tape, (before, move, after, w) => {
          // The crash count is the fold's own: one per captured failure, back to 0 only after a
          // healthy interval while idle.
          expect(after.crashes, "crashes follow the fold's account").toBe(w.crashes);

          if (move.stale === true) {
            return;
          }

          if (move.name === "exit_written" && before.journal._tag === "writing_exit") {
            // Backoff and the brake's deadline count from the exit's time, never the throw's.
            expect(move.msg.at, "the fold's clock is the exit's").toBe(w.at);

            if (before.journal.origin._tag === "manual") {
              expect(after.journal).toMatchObject({
                _tag: "waiting_start",
                timing: { _tag: "immediate" },
              });

              return;
            }

            const wait = Math.min(
              p.backoff.minMs * 2 ** Math.min(w.crashes - 1, 53),
              p.backoff.maxMs,
            );
            const earliest = w.at + wait;
            const opening = roomAt(w.restarts, earliest, p);

            if (opening === earliest) {
              expect(after.journal, `crash ${w.crashes} is inside the budget`).toMatchObject({
                _tag: "waiting_start",
                timing: { _tag: "scheduled", until: earliest },
              });
            } else {
              expect(after.journal, `crash ${w.crashes} trips the brake`).toMatchObject({
                _tag: "writing_down",
                recovery: { process: before.journal.process, crashes: w.crashes, until: opening },
              });
            }
          }

          if (move.name === "due" && before.journal._tag === "waiting_recovery") {
            const until = before.journal.recovery.until;
            expect(after.journal).toMatchObject(
              w.at >= until
                ? { _tag: "waiting_start", timing: { _tag: "scheduled", until } }
                : before.journal,
            );
          }

          if (
            move.name === "started_early" ||
            (move.name === "advance" && before.journal._tag !== "idle")
          ) {
            expect(after).toEqual(before);
          }
        });

        for (const tag of w.reached) {
          seen.add(tag);
        }
      }),
      {
        seed: SEED,
        numRuns: RUNS,
        // T271 decision check: one crash inside the budget wrote a down event.
        examples: [
          [
            Schema.decodeUnknownSync(Policy)({
              ...policy,
              maxDeliveries: 1,
              backoff: { ...policy.backoff, resetAfterMs: 1_000_000 },
            }),
            // received, begin fresh, threw (dead at limit 1), dead written, exit written.
            Arr.map([0, 0, 1, 0, 0], (move) => ({ move, pick: 0, gap: 0, error: "TypeError" })),
          ],
          // pinned: healthy for exactly resetAfterMs resets the crash count (P34 compares with >=).
          // begin saved, threw, exit written, wait out the backoff, started, checkpointed, then
          // two idle advances that end exactly resetAfterMs after the checkpoint.
          [
            Schema.decodeUnknownSync(Policy)(policy),
            Arr.map(
              [
                { move: 4, gap: 0 },
                { move: 1, gap: 0 },
                { move: 0, gap: 0 },
                { move: 0, gap: policy.backoff.minMs },
                { move: 1, gap: 0 },
                { move: 0, gap: 0 },
                { move: 6, gap: policy.backoff.resetAfterMs / 2 },
                { move: 6, gap: policy.backoff.resetAfterMs / 2 },
              ],
              (cell) => ({ ...cell, pick: 0, error: "TypeError" }),
            ),
          ],
        ],
      },
    );

    for (const tag of ["writing_down", "waiting_recovery", "started", "started_early", "adopted"]) {
      expect(seen.has(tag), `the fold reaches ${tag}`).toBe(true);
    }
  });

  // J8 / p80, the brake's reach, kept from P34: every accepted policy, delivery limits 1 to 32 and
  // intensity to 44, trips its brake on crash intensity + 1 and never before. Each cycle's moves are
  // chosen from the journal it is in; the tape picks the letter, the time alive and the error class.
  // Plant: an unreachable brake, or a down before the window is full.
  it("J8: every generated policy trips its brake at crash intensity + 1, and a letter goes dead at its limit", () => {
    const G = 50;

    const Cycle = fc.record({
      // Mostly a held letter, so high delivery limits are reached too.
      reuse: fc.integer({ min: 0, max: 7 }).map((n) => n > 0),
      pick: fc.noBias(fc.nat()),
      alive: fc.integer({ min: 0, max: G }),
      // The exit lands this long after the throw: backoff counts from the exit.
      exit: fc.integer({ min: 0, max: G }),
      late: fc.integer({ min: 0, max: G }),
      error: fcErrorClass.filter((e) => e.length <= 40),
    });

    const cases = fc
      .record({
        deliveries: fc.integer({ min: 1, max: 32 }),
        extra: fc.integer({ min: 1, max: 12 }),
        minMs: fc.integer({ min: 1, max: 200 }),
        spread: fc.integer({ min: 0, max: 800 }),
        slack: fc.integer({ min: 0, max: 5000 }),
      })
      .chain(({ deliveries, extra, minMs, spread, slack }) => {
        const intensity = deliveries + extra;
        const maxMs = minMs + spread;
        let total = 0;

        // Every wait up to the tripping crash, and the most time the tape spends alive, exiting or late,
        // fit in one window, so the brake must trip on crash intensity + 1.
        for (let n = 0; n <= intensity; n++) {
          total += Math.min(minMs * 2 ** n, maxMs);
        }

        const accepted = Schema.decodeUnknownSync(Policy)({
          maxDeliveries: deliveries,
          intensity,
          periodMs: total + 3 * intensity * G + 1 + slack,
          backoff: { minMs, maxMs, resetAfterMs: 1_000_000_000 },
        });

        return fc.tuple(
          fc.constant(accepted),
          fc.array(Cycle, { minLength: intensity + 1, maxLength: intensity + 1 }),
        );
      });

    const seen = new Set<string>();

    fc.assert(
      fc.property(cases, ([p, cycles]) => {
        let model = supervisor.init(null, ctx(p))[0];
        let at = 0;
        let pids = 0;
        let crashes = 0;
        const restarts: Array<number> = [];
        const tries = new Map<string, number>();

        const send = (msg: Msg): Model => {
          const after = step(model, msg);
          expect(after, `${msg._tag} from ${model.journal._tag} moved the journal`).not.toEqual(
            model,
          );
          model = after;

          return after;
        };

        for (const cycle of cycles) {
          // From idle: a letter the fold still holds open, or a new one.
          const open = Arr.map(
            Arr.filter([...tries], ([, n]) => n < p.maxDeliveries),
            ([letter]) => letter,
          );

          const letter =
            cycle.reuse && open.length > 0
              ? open[cycle.pick % open.length]!
              : `letter-${tries.size + 1}`;
          expect(model.journal._tag).toBe("idle");
          const process = model.journal._tag === "idle" ? model.journal.process : A;

          if (!tries.has(letter)) {
            send({ ...Tag.cases.received.make({}), receipt: receiptFor(letter, process) });
            tries.set(letter, 0);
          }

          at += cycle.alive;
          send({
            ...Tag.cases.begin.make({}),
            process,
            letter,
            build: model.build,
            phase: "fresh",
            at,
          });
          const seq = model.seq;
          send({ ...Tag.cases.admitted.make({}), seq, receipt: receiptFor(letter, process) });
          send({
            ...Tag.cases.threw.make({}),
            seq,
            error: cycle.error,
            reason: reasonFor("fresh", cycle.error),
            from: from(),
          });
          crashes++;
          tries.set(letter, tries.get(letter)! + 1);

          if (tries.get(letter) === p.maxDeliveries) {
            expect(
              model.journal,
              `letter ${letter} goes dead on try ${p.maxDeliveries}`,
            ).toMatchObject({
              _tag: "writing_dead",
            });
            seen.add(`dead:${p.maxDeliveries}`);
            send({ ...Tag.cases.dead_written.make({}), seq });
          }

          expect(model.journal._tag).toBe("writing_exit");
          at += cycle.exit;
          send({
            ...Tag.cases.exit_written.make({}),
            process,
            restarts: [...restarts],
            at,
            program: PROGRAM,
          });
          const earliest = at + Math.min(p.backoff.minMs * 2 ** (crashes - 1), p.backoff.maxMs);

          if (crashes === p.intensity + 1) {
            // Down holds until the first restart of the full window leaves it, past the window itself.
            const until = Math.max(earliest, restarts[0]! + p.periodMs + 1);
            expect(until).toBeGreaterThan(p.periodMs);
            expect(model.journal, `crash ${crashes} trips the brake`).toMatchObject({
              _tag: "writing_down",
              recovery: { process, crashes, until },
            });
            seen.add(`brake:${p.intensity}`);

            return;
          }

          const j = model.journal;
          expect(j, `crash ${crashes} of ${p.intensity} restarts`).toMatchObject({
            _tag: "waiting_start",
            timing: { _tag: "scheduled", until: earliest },
          });

          if (j._tag !== "waiting_start" || j.timing._tag !== "scheduled") {
            return;
          }

          at = j.timing.until + cycle.late;
          pids++;
          send({ ...Tag.cases.started.make({}), id: j.request.id, process: pid(pids), at });
          restarts.push(at);
          send({
            ...Tag.cases.checkpointed.make({}),
            after: process,
            process: pid(pids),
            restarts: [...restarts],
            at,
          });
        }

        expect.unreachable(`the tape of ${cycles.length} crashes ended before the brake`);
      }),
      { seed: SEED, numRuns: RUNS },
    );

    const brakes = Arr.map(
      Arr.filter([...seen], (s) => Str.startsWith("brake:")(s)),
      (s) => Number(Str.slice(6)(s)),
    );

    const deads = Arr.map(
      Arr.filter([...seen], (s) => Str.startsWith("dead:")(s)),
      (s) => Number(Str.slice(5)(s)),
    );

    expect(Math.max(...brakes), "intensity coverage reaches past 32").toBeGreaterThan(32);
    expect(Math.max(...deads), "delivery limits past 16 go dead").toBeGreaterThan(16);
  });

  // J10. A stale or duplicate completion cannot advance another operation.
  // Plant: apply a completion without checking its identity.
  it("J10: a completion of earlier work, replayed against the current journal, changes nothing", () => {
    const seen = new Set<string>();
    fc.assert(
      fc.property(policies, tapes, (p, tape) => {
        const w = walk(p, tape, (before, move, after) => {
          expect(
            move.stale === true && canon(after) !== canon(before),
            `a stale ${move.msg._tag} changed the journal`,
          ).toBe(false);

          if (move.stale === true) {
            seen.add("stale_completion");
          }
        });

        for (const tag of w.reached) {
          seen.add(tag);
        }
      }),
      { seed: SEED, numRuns: RUNS },
    );
    expect(seen.has("stale_completion")).toBe(true);
  });

  // L7 (P15 slice 1). `swapped` while idle on that process moves the journal's build, so a crash
  // restart starts on the code the process runs now (P34, OTP's supervisor); in any other journal,
  // or for another process, it changes nothing. The Model round-trips its schema at every step.
  // Plant: leave `s.build` on the old hash; apply `swapped` while stepping.
  it("L7: swapped while idle moves the build a crash restart starts on; in any other journal it changes nothing", () => {
    const seen = new Set<string>();
    fc.assert(
      fc.property(policies, tapes, (p, tape) => {
        // The fold's own account of the build the process runs now.
        let build = BUILD;
        walk(
          p,
          tape,
          (before, move, after) => {
            expect(valid(after), `reached ${after.journal._tag}`).toBe(true);
            expect(decodes(roundTrip(after))).toBe(true);

            if (move.msg._tag === "swapped") {
              const j = before.journal;

              if (j._tag === "idle" && j.process === move.msg.process) {
                expect(after).toEqual({ ...before, build: move.msg.build });
                build = String(move.msg.build);
                seen.add("swapped_idle");
              } else {
                expect(after, `swapped in ${j._tag} for ${move.name}`).toEqual(before);
                seen.add(j._tag === "idle" ? "swapped_foreign" : "swapped_busy");
              }
            } else if (
              move.stale !== true &&
              move.name === "checkpointed" &&
              before.journal._tag === "checkpointing"
            ) {
              const origin = before.journal.origin;
              build = origin._tag === "manual" ? origin.request.build : build;
            } else if (move.stale !== true && move.name === "adopted" && after !== before) {
              build = String(move.msg.build);
            }

            expect(after.build, `after ${move.name}`).toBe(build);
            const j = after.journal;

            if (j._tag === "waiting_start" && j.origin._tag === "crash" && move.name !== "stale") {
              expect(
                j.request.code.hash,
                "a crash restart starts on the code the process runs now",
              ).toBe(build);

              if (build !== BUILD) {
                seen.add("crash_after_swap");
              }
            }
          },
          { swaps: true },
        );
      }),
      { seed: SEED, numRuns: 300 },
    );

    for (const tag of ["swapped_idle", "swapped_busy", "swapped_foreign", "crash_after_swap"]) {
      expect(seen.has(tag), `the fold reaches ${tag}`).toBe(true);
    }
  });

  // J11. Saving at any prefix and resuming equals the fold that never stopped.
  // Plant: omit origin, deadline or successor from the saved model.
  it("J11: the saved journal at every prefix resumes to the same models as the unbroken fold", () => {
    fc.assert(
      fc.property(policies, tapes, (p, tape) => {
        const msgs: Array<Msg> = [];
        walk(p, tape, (_before, move) => {
          msgs.push(move.msg);
        });
        syncTest(supervisor, ctx(p), {
          // SAFETY: these msgs are the walk's moves, each one of the supervisor's own messages.
          msgs: msgs as never,
          seed: SEED,
          encode: (model) => Schema.encodeSync(Supervision)(model),
          decode: (raw) => Schema.decodeUnknownSync(Supervision)(raw),
          equals: (a, b) => canon(a) === canon(b),
        });
      }),
      { seed: SEED, numRuns: RUNS },
    );
  });
});

/** Invalid copies of one saved model: a wrong tag, a missing payload, an old version, a broken identity. */
const mutations = (saved: unknown, pick: number): ReadonlyArray<unknown> => {
  // SAFETY: saved is an encoded Supervision model, which holds a journal and a list of receipts.
  const raw = saved as {
    journal: Record<string, unknown>;
    receipts: Array<Record<string, unknown>>;
  };
  const journal = raw.journal;
  const fields = Arr.filter(Rec.keys(journal), (key) => key !== "_tag");
  const dropped = fields[pick % Math.max(fields.length, 1)];

  const broken: Array<unknown> = [
    { ...raw, journal: { ...journal, _tag: "starting" } },
    {
      ...raw,
      journal: Rec.fromEntries(Arr.filter(Rec.toEntries(journal), ([key]) => key !== dropped)),
    },
    { ...raw, v: 1 },
  ];

  if (journal._tag === "writing_dead") {
    // SAFETY: a writing_dead journal holds its `failure`, a fresh Failure (internal/recovery.ts), which names its `letter`.
    const failure = journal.failure as { letter: string };
    // The exact fresh failure's receipt must be there, terminal and its own.
    broken.push({ ...raw, receipts: Arr.filter(raw.receipts, (r) => r.letter !== failure.letter) });
    broken.push({
      ...raw,
      receipts: Arr.map(raw.receipts, (r) =>
        r.letter === failure.letter ? { ...r, result: null } : r,
      ),
    });
    broken.push({
      ...raw,
      receipts: Arr.map(raw.receipts, (r) =>
        r.letter === failure.letter ? { ...r, process: pid(39) } : r,
      ),
    });
  }

  if (journal._tag === "checkpointing") {
    broken.push({
      ...raw,
      journal: Rec.fromEntries(Arr.filter(Rec.toEntries(journal), ([key]) => key !== "after")),
    });
  }

  if (journal._tag === "stepping") {
    // SAFETY: a stepping journal holds its attempt, an object.
    broken.push({
      ...raw,
      journal: { ...journal, attempt: { ...(journal.attempt as object), seq: 0 } },
    });
  }

  // A crash origin names the process its journal replaces; a foreign failure process is refused.
  // SAFETY: in supervisor.ts's Journal, the writing_exit, writing_down, waiting_recovery, waiting_start and
  // checkpointing cases hold `origin`, an Origin (crash with its failure, or manual with its request); the
  // other seven cases have none and read `undefined`, which is why the next line reads `origin?._tag`.
  const origin = journal.origin as {
    _tag: string;
    failure?: object;
    request?: { id: string; build: string };
  };

  if (origin?._tag === "crash") {
    const failure = { ...origin.failure, process: FOREIGN };
    broken.push({ ...raw, journal: { ...journal, origin: { ...origin, failure } } });
  }

  // A person's restart starts with its own saved request ID and build.
  if (journal._tag === "waiting_start" && origin._tag === "manual") {
    // SAFETY: every waiting_start journal holds its `request`, a Start `again` (processes/internal/processTable.ts) with its id and code.
    const request = journal.request as { id: string; code: Record<string, unknown> };
    broken.push({
      ...raw,
      journal: { ...journal, request: { ...request, id: `${request.id}:other` } },
    });
    broken.push({
      ...raw,
      journal: {
        ...journal,
        request: {
          ...request,
          code: { ...request.code, hash: `${String(request.code.hash)}:other` },
        },
      },
    });
  }

  // A checkpoint's successor is never its predecessor.
  if (journal._tag === "checkpointing") {
    broken.push({ ...raw, journal: { ...journal, after: journal.process } });
  }

  return broken;
};

// J13 (type). A journal case carries what it uses: tsc checks these uncalled lines.
// Plant: make the checkpoint's predecessor optional, or allow an attempt beside every state.
const j13 = () => {
  expectTypeOf<Extract<Journal, { _tag: "checkpointing" }>["after"]>().toEqualTypeOf<string>();
  expectTypeOf<Extract<Journal, { _tag: "checkpointing" }>["process"]>().toEqualTypeOf<string>();
  expectTypeOf<Model>().not.toHaveProperty("pending");
  expectTypeOf<Model>().not.toHaveProperty("attempt");
  expectTypeOf<Model>().not.toHaveProperty("recovery");
  expectTypeOf<Model>().not.toHaveProperty("restart");
  expectTypeOf<Extract<Journal, { _tag: "idle" }>>().not.toHaveProperty("attempt");
  expectTypeOf<
    Extract<Journal, { _tag: "writing_dead" }>["failure"]["_tag"]
  >().toEqualTypeOf<"fresh">();
};

void j13;

describe("P13 A11 saved admission work", () => {
  it("A11: checking, admission, reply and cleanup survive every JSON cut; stale completion cannot close work", () => {
    const reached = new Set<string>();

    const paths = tapes.map((tape) => {
      let model = supervisor.init(null, ctx())[0];
      let letters = 0;
      const messages: Array<typeof supervisor.msg.Type> = [];

      const send = (msg: Msg) => {
        const checked = Schema.decodeUnknownSync(Schema.toType(supervisor.msg))(msg);
        messages.push(checked);
        model = applyCell(supervisor, model, checked)[0];
      };

      for (const cell of tape) {
        const j = model.journal;

        if (j._tag === "idle") {
          send({
            ...Tag.cases.begin.make({}),
            process: j.process,
            letter: `fresh-${++letters}`,
            build: BUILD,
            phase: "fresh",
            at: cell.gap,
          });
        } else if (j._tag === "checking") {
          const choices = ["admitted", "refused", "abandoned"] as const;
          const move = choices[cell.move % choices.length]!;
          const seq = j.attempt.seq;

          if (move === "admitted") {
            send({
              ...Tag.cases[move].make({}),
              seq,
              receipt: receiptFor(j.attempt.letter, j.attempt.process),
            });
          } else if (move === "refused") {
            send({
              ...Tag.cases[move].make({}),
              seq,
              reply: {
                name: NAME,
                id: j.attempt.letter,
                parent: "input_0000000000e008000000000001",
                by: from().by,
                for: from().for,
                digest: `sha256:${j.attempt.letter}`,
                answer: { _tag: "refused", reason: "changed_elsewhere", now: cell.gap },
              },
            });
          } else {
            send({ ...Tag.cases[move].make({}), seq });
          }
        } else if (j._tag === "stepping") {
          send({
            ...(cell.move % 2 === 0 ? Tag.cases.finished : Tag.cases.abandoned).make({}),
            seq: j.attempt.seq,
          });
        } else if (j._tag === "writing_reply") {
          send({ ...Tag.cases.reply_written.make({}), seq: j.attempt.seq });
        } else if (j._tag === "clearing_attempt") {
          send({ ...Tag.cases.attempt_cleared.make({}), seq: j.attempt.seq });
        }
      }

      return messages;
    });

    propertyTrace(
      supervisor,
      ctx(),
      paths,
      (steps) => {
        for (const trace of steps) {
          const before = trace.prev;
          const after = trace.next;
          const message = trace.msg;
          reached.add(message._tag);
          expect(after.crashes).toBe(0);
          expect(after.observations).toEqual([]);

          if (message._tag === "begin") {
            expect(after.journal).toMatchObject({
              _tag: "checking",
              attempt: { letter: message.letter, phase: "fresh" },
            });
            expect(after.receipts).toEqual(before.receipts);
          }

          if (message._tag === "admitted") {
            expect(after.journal).toMatchObject({
              _tag: "stepping",
              attempt: { seq: message.seq },
            });
            expect(
              Option.getOrUndefined(
                Arr.findFirst(after.receipts, (r) => r.letter === message.receipt.letter),
              )?.input,
            ).toEqual(message.receipt.input);
            expect(
              // SAFETY: roundTrip answers an encoded Supervision model, an object.
              decodes({ ...(roundTrip(after) as object), receipts: [] }),
              "fresh stepping without the admitted input cannot load",
            ).toBe(false);
          }

          if (message._tag === "refused") {
            expect(after.journal).toMatchObject({ _tag: "writing_reply", reply: message.reply });
            expect(after.receipts).toEqual(before.receipts);
          }

          if (
            after.journal._tag === "checking" ||
            after.journal._tag === "writing_reply" ||
            after.journal._tag === "clearing_attempt"
          ) {
            expect(
              step(after, { ...Tag.cases.finished.make({}), seq: after.journal.attempt.seq }),
            ).toEqual(after);
          }

          if ("attempt" in after.journal) {
            for (const type of [
              "admitted",
              "refused",
              "reply_written",
              "abandoned",
              "attempt_cleared",
              "check_threw",
            ]) {
              const stale = {
                ...message,
                type,
                seq: after.journal.attempt.seq + 1000,
                receipt: receiptFor("stale", A),
                reply: {
                  name: NAME,
                  id: "stale",
                  parent: "input_0000000000e008000000000001",
                  by: from().by,
                  for: from().for,
                  digest: "stale",
                  answer: { _tag: "refused", reason: "stale" },
                },
                error: "TypeError",
                reason: reasonFor("fresh", "TypeError"),
                from: from(),
              };

              expect(step(after, stale)).toEqual(after);
            }
          }
        }

        syncTest(supervisor, ctx(), {
          msgs: Arr.map(steps, (s) => s.msg),
          encode: Schema.encodeSync(Supervision),
          decode: Schema.decodeUnknownSync(Supervision),
          equals: (a, b) => canon(a) === canon(b),
          seed: SEED,
        });

        return true;
      },
      { seed: SEED, numRuns: 100 },
    );
    expect([...reached]).toEqual(
      expect.arrayContaining([
        "begin",
        "admitted",
        "refused",
        "abandoned",
        "finished",
        "reply_written",
        "attempt_cleared",
      ]),
    );
  });
});
