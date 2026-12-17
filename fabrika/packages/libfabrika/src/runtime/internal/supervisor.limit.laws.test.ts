// Ticket 2853, fabrika/: the delivery limit is worked out once, and a captured failure's phase has one
// source. Laws L1 to L3 of the plan, on the real `supervisor` init and reducer and on the domain
// functions it and the runner share: `deliveryLimit`, `capture` and `crashWord`.
// Ticket 2927: a new program limit lands only while the journal is idle; open work keeps the limit
// it was charged by. Laws T2927 L1 to L4, on the same reducer and the shared supervisor walk.
import { applyCell } from "@demlik/tea";
import { expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import * as fc from "fast-check";

import { fcProcessIds } from "../../Id.test-support.ts";
import { A, fcErrorClass, from } from "../../processes/Process.test-support.ts";
import { crashWord, fromFailure } from "./exitReason.ts";
import {
  capture,
  deliveryLimit,
  type Policy,
  type Supervision,
  SupervisorMsg,
  supervisor,
} from "./supervisor.ts";
import { longTapes, policies, walk } from "./supervisor.walk.test-support.ts";

const SEED = 119120;

const RUNS = 100;

const NAME = "counter:1";

const BUILD = "build-a";

const LETTER = "letter_1";

const pid = (n: number): string => `process_0000000000e00900${Str.padStart(10, "0")(String(n))}`;

/** A policy whose brake never trips first: 32 restarts fit in one wide window. */
const policyWith = (maxDeliveries: number): Policy => ({
  maxDeliveries,
  intensity: 32,
  periodMs: 1_000_000,
  backoff: { minMs: 1, maxMs: 1, resetAfterMs: 1 },
});

const apply = (model: Supervision, msg: SupervisorMsg): Supervision =>
  applyCell(supervisor, model, msg)[0];

const boot = (policy: Policy, process = A): Supervision =>
  supervisor.init(null, { policy, process, name: NAME, build: BUILD, at: 0 })[0];

const receiptFor = (letter: string, process: string) => ({
  letter,
  input: { id: letter, m: { _tag: "poison", key: letter } },
  digest: `sha256:${letter}`,
  errors: [],
  tries: 0,
  result: null,
  process,
});

/** Generator (d): a policy limit 1 to 32, and a program limit none or 1 to 32. */
const limits = fc.record({
  policy: fc.integer({ min: 1, max: 32 }),
  program: fc.option(fc.integer({ min: 1, max: 32 }), { nil: null }),
});

/** Generator (e): one attempt, and the error its throw captured. */
const attempts = fc.record({
  phase: fc.constantFrom("fresh" as const, "saved" as const),
  process: fcProcessIds,
  letter: fc.string({ minLength: 1, maxLength: 40 }),
  build: fc.string({ minLength: 1, maxLength: 40 }),
  seq: fc.integer({ min: 1, max: 1000 }),
  at: fc.integer({ min: 0, max: 1_000_000_000 }),
});

/** A failed process's exit is written and its successor checkpointed: the journal is idle again. */
const restart = (model: Supervision, process: string, next: string): Supervision => {
  const exited = apply(
    model,
    SupervisorMsg.cases.exit_written.make({ process, restarts: [], at: 0, program: "counter" }),
  );
  const j = exited.journal;

  if (j._tag !== "waiting_start" || j.timing._tag !== "scheduled") {
    return exited;
  }

  const started = apply(
    exited,
    SupervisorMsg.cases.started.make({ id: j.request.id, process: next, at: j.timing.until }),
  );

  return apply(
    started,
    SupervisorMsg.cases.checkpointed.make({
      after: process,
      process: next,
      restarts: [],
      at: j.timing.until,
    }),
  );
};

it("T2853 L1: the limit is the program's, else the policy's; a new letter turns dead at exactly that many tries, and the dead journal names it", () => {
  fc.assert(
    fc.property(limits, ({ policy, program }) => {
      let model = boot(policyWith(policy));
      model = apply(model, SupervisorMsg.cases.limited.make({ maxDeliveries: program }));
      model = apply(model, SupervisorMsg.cases.received.make({ receipt: receiptFor(LETTER, A) }));
      const limit = program ?? policy;
      expect(deliveryLimit(model)).toBe(limit);

      let process = A;

      for (let tries = 1; tries <= limit; tries++) {
        model = apply(
          model,
          SupervisorMsg.cases.begin.make({
            process,
            letter: LETTER,
            build: BUILD,
            phase: "fresh",
            at: tries,
          }),
        );
        const j = model.journal;
        expect(j._tag, `try ${tries} begins a check`).toBe("checking");
        const seq = j._tag === "checking" ? j.attempt.seq : 0;
        model = apply(
          model,
          SupervisorMsg.cases.check_threw.make({
            seq,
            receipt: receiptFor(LETTER, process),
            error: "TypeError",
            reason: { _tag: "crashed", phase: "step", error: "TypeError" },
            from: from(),
          }),
        );
        const receipt = Option.getOrUndefined(
          Arr.findFirst(model.receipts, (r) => r.letter === LETTER),
        );
        expect(receipt?.tries, `try ${tries} is charged`).toBe(tries);

        if (tries < limit) {
          expect(receipt?.result, `try ${tries} is not dead yet`).toBeNull();
          expect(model.journal._tag).toBe("writing_exit");
          const next = pid(tries);
          model = restart(model, process, next);
          expect(model.journal).toEqual({ _tag: "idle", process: next });
          process = next;
          continue;
        }

        expect(receipt?.result).toEqual({ _tag: "refused", reason: "dead" });
        expect(model.journal).toMatchObject({
          _tag: "writing_dead",
          failure: { _tag: "fresh", letter: LETTER },
        });
      }
    }),
    { seed: SEED, numRuns: RUNS },
  );
});

it("T2853 L2: capture keeps the attempt's phase and fields and adds the error; crashWord maps fresh to step and saved to saved_letter, as fromFailure reports", () => {
  fc.assert(
    fc.property(attempts, fcErrorClass, (attempt, error) => {
      const { phase, at: _at, ...fields } = attempt;
      const failure = capture(attempt, error);
      expect(failure).toEqual({ _tag: phase, ...fields, error });
      expect(crashWord(phase)).toBe(phase === "fresh" ? "step" : "saved_letter");
      expect(fromFailure(failure)).toEqual({ _tag: "crashed", phase: crashWord(phase), error });
    }),
    { seed: SEED, numRuns: RUNS },
  );
});

it("T2853 L3: a saved attempt that throws charges no receipt, records phase saved and its successor starts for saved_letter; a new one charges one try and starts for step", () => {
  fc.assert(
    fc.property(attempts, fcErrorClass, (attempt, error) => {
      const { phase, letter, process } = attempt;
      const word = crashWord(phase);
      let model = boot(policyWith(3), process);
      model = apply(
        model,
        SupervisorMsg.cases.received.make({ receipt: receiptFor(letter, process) }),
      );
      model = apply(
        model,
        SupervisorMsg.cases.begin.make({
          process,
          letter,
          build: attempt.build,
          phase,
          at: attempt.at,
        }),
      );
      const j = model.journal;
      expect(j._tag, "a new letter is checked first; a saved one steps at once").toBe(
        phase === "fresh" ? "checking" : "stepping",
      );
      const seq = j._tag === "checking" || j._tag === "stepping" ? j.attempt.seq : 0;
      const reason = { _tag: "crashed" as const, phase: word, error };
      model = apply(
        model,
        phase === "fresh"
          ? SupervisorMsg.cases.check_threw.make({
              seq,
              receipt: receiptFor(letter, process),
              error,
              reason,
              from: from(),
            })
          : SupervisorMsg.cases.threw.make({ seq, error, reason, from: from() }),
      );
      const receipt = Option.getOrUndefined(
        Arr.findFirst(model.receipts, (r) => r.letter === letter),
      );
      expect(receipt?.tries, "only a new letter is charged").toBe(phase === "fresh" ? 1 : 0);
      expect(model.observations.at(-1)).toMatchObject({ phase, letter, error });
      expect(model.journal).toMatchObject({
        _tag: "writing_exit",
        origin: { failure: { _tag: phase } },
      });

      const exited = apply(
        model,
        SupervisorMsg.cases.exit_written.make({
          process,
          restarts: [],
          at: attempt.at,
          program: "counter",
        }),
      );
      expect(exited.journal).toMatchObject({ _tag: "waiting_start", request: { reason: word } });
    }),
    { seed: SEED, numRuns: RUNS },
  );
});

/** Generator (f): a late program limit, none or 1 to 32, that differs from the program limit and from the limit in force. */
const lateFor = ({ policy, program }: { policy: number; program: number | null }) =>
  fc
    .option(fc.integer({ min: 1, max: 32 }), { nil: null })
    .filter((m) => m !== program && m !== (program ?? policy));

/** Generators (d) and (f) together: the limits a model boots with, and a late limit that differs. */
const lateLimits = limits.chain((l) => fc.tuple(fc.constant(l), lateFor(l)));

/** The model after one letter went dead at its limit, and the process it went dead on. */
const deadAt = (
  policy: number,
  program: number | null,
): { model: Supervision; process: string } => {
  let model = boot(policyWith(policy));
  model = apply(model, SupervisorMsg.cases.limited.make({ maxDeliveries: program }));
  model = apply(model, SupervisorMsg.cases.received.make({ receipt: receiptFor(LETTER, A) }));
  const limit = program ?? policy;
  let process = A;

  for (let tries = 1; tries <= limit; tries++) {
    model = apply(
      model,
      SupervisorMsg.cases.begin.make({
        process,
        letter: LETTER,
        build: BUILD,
        phase: "fresh",
        at: tries,
      }),
    );
    const j = model.journal;
    const seq = j._tag === "checking" ? j.attempt.seq : 0;
    model = apply(
      model,
      SupervisorMsg.cases.check_threw.make({
        seq,
        receipt: receiptFor(LETTER, process),
        error: "TypeError",
        reason: { _tag: "crashed", phase: "step", error: "TypeError" },
        from: from(),
      }),
    );

    if (tries < limit) {
      const next = pid(tries);
      model = restart(model, process, next);
      process = next;
    }
  }

  return { model, process };
};

/** The model's own program limit, as the `limited` Msg spells it. */
const programOf = (model: Supervision): number | null => model.maxDeliveries ?? null;

it("T2927 L1: a limited outside idle returns the very same model, in every journal state the walk reaches; inside idle it sets or clears the program limit and nothing else", () => {
  const states = new Set<string>();
  const busy = new Set<string>();
  let idleSet = 0;

  fc.assert(
    fc.property(policies, longTapes, (p, tape) => {
      walk(
        p,
        tape,
        (before, move, after) => {
          const tag = before.journal._tag;
          states.add(tag);

          if (move.msg._tag !== "limited") {
            return;
          }

          const value = move.msg.maxDeliveries === null ? null : Number(move.msg.maxDeliveries);

          if (tag !== "idle") {
            expect(after, `limited ${value} in ${tag}`).toBe(before);
            busy.add(tag);

            return;
          }

          if (programOf(before) === value) {
            expect(after, "an idle limited that names the limit in force").toBe(before);

            return;
          }

          const { maxDeliveries: _old, ...rest } = before;
          expect(after).toEqual(value === null ? rest : { ...rest, maxDeliveries: value });
          idleSet++;
        },
        { limits: true },
      );
    }),
    { seed: SEED, numRuns: RUNS },
  );

  expect(idleSet, "some idle limited changes the limit").toBeGreaterThan(0);

  for (const tag of [
    "checking",
    "stepping",
    "writing_dead",
    "writing_exit",
    "waiting_start",
    "checkpointing",
    "writing_reply",
    "clearing_attempt",
    ...Arr.filter([...states], (t) => t !== "idle"),
  ]) {
    expect(busy.has(tag), `the walk sends a busy limited in ${tag}`).toBe(true);
  }
});

it("T2927 L2: the limit in force is always the one the last idle limited set, else the policy's, and every fresh throw is judged by it", () => {
  let judged = 0;

  fc.assert(
    fc.property(policies, longTapes, (p, tape) => {
      walk(
        p,
        tape,
        (before, move, after, w) => {
          const account = w.limit ?? p.maxDeliveries;
          expect(deliveryLimit(after), `after ${move.name} from ${before.journal._tag}`).toBe(
            account,
          );

          const j = before.journal;

          if (
            move.stale !== true &&
            (move.name === "threw" || move.name === "check_threw") &&
            (j._tag === "stepping" || j._tag === "checking") &&
            j.attempt.phase === "fresh"
          ) {
            const letter = j.attempt.letter;
            const receipt = Option.getOrUndefined(
              Arr.findFirst(after.receipts, (r) => r.letter === letter),
            );
            const tries = receipt?.tries ?? 0;
            expect(receipt?.result ?? null, `try ${tries} of ${account}`).toEqual(
              tries >= account ? { _tag: "refused", reason: "dead" } : null,
            );
            judged++;
          }
        },
        { limits: true },
      );
    }),
    { seed: SEED, numRuns: RUNS },
  );

  expect(judged, "some fresh throw is judged").toBeGreaterThan(0);
});

it("T2927 L3: a letter dead at limit n keeps n: a late limited changes nothing in writing_dead or in the exit after it, and lands once the restart is idle", () => {
  fc.assert(
    fc.property(lateLimits, ([{ policy, program }, late]) => {
      const limit = program ?? policy;
      const { model: dead, process } = deadAt(policy, program);
      expect(dead.journal._tag).toBe("writing_dead");

      expect(
        apply(dead, SupervisorMsg.cases.limited.make({ maxDeliveries: late })),
        "in writing_dead",
      ).toBe(dead);
      expect(deliveryLimit(dead)).toBe(limit);
      const receipt = Option.getOrUndefined(
        Arr.findFirst(dead.receipts, (r) => r.letter === LETTER),
      );
      expect(receipt).toMatchObject({ tries: limit, result: { _tag: "refused", reason: "dead" } });

      const seq = dead.journal._tag === "writing_dead" ? dead.journal.failure.seq : 0;
      const exiting = apply(dead, SupervisorMsg.cases.dead_written.make({ seq }));
      expect(exiting.journal._tag).toBe("writing_exit");
      expect(
        apply(exiting, SupervisorMsg.cases.limited.make({ maxDeliveries: late })),
        "in writing_exit",
      ).toBe(exiting);

      const idle = restart(exiting, process, pid(99));
      expect(idle.journal).toEqual({ _tag: "idle", process: pid(99) });
      const landed = apply(idle, SupervisorMsg.cases.limited.make({ maxDeliveries: late }));
      expect(programOf(landed)).toBe(late);
      expect(deliveryLimit(landed)).toBe(late ?? policy);
    }),
    { seed: SEED, numRuns: RUNS },
  );
});

/** Generator (g): one prepared swap that decodes, to a new build, with its own program limit. */
const swapOf = (process: string, maxDeliveries: number | null) =>
  SupervisorMsg.cases.swap_prepared.make({
    change: {
      process,
      load: "load-1",
      program: "counter",
      was: BUILD,
      checkpoint: { saved: { v: 1, build: "build-b", model: {}, after: 0 }, turn: null, cmds: [] },
      from: 1,
      ran: [],
      origin: from({ build: "build-b" }),
      pos: 0,
      view: null,
      wake: null,
      maxDeliveries,
    },
  });

it("T2927 L4: in swapping, a late limited changes nothing, and swap_completed installs the change's own limit", () => {
  fc.assert(
    fc.property(lateLimits, limits, ([{ policy, program }, late], swap) => {
      let model = boot(policyWith(policy));
      model = apply(model, SupervisorMsg.cases.limited.make({ maxDeliveries: program }));
      const swapping = apply(model, swapOf(A, swap.program));
      expect(swapping.journal._tag).toBe("swapping");

      expect(
        apply(swapping, SupervisorMsg.cases.limited.make({ maxDeliveries: late })),
        "in swapping",
      ).toBe(swapping);

      const done = apply(swapping, SupervisorMsg.cases.swap_completed.make({ load: "load-1" }));
      expect(done.journal).toEqual({ _tag: "idle", process: A });
      expect(programOf(done)).toBe(swap.program);
      expect(deliveryLimit(done)).toBe(swap.program ?? policy);
    }),
    { seed: SEED, numRuns: RUNS },
  );
});
