// Ticket 2928, next/: a begin the journal takes opens exactly its own attempt, and one it refuses
// answers the same model. The runner's `booted` rests on this: after `complete(begin)` the journal
// is stepping on the begin's own letter, so it checks no letter again. Law J14 of the plan, on the
// real `supervisor` init and reducer.
import { applyCell } from "@demlik/tea";
import { expect, it } from "@effect/vitest";
import * as fc from "fast-check";
import { fcProcessIds } from "../../Id.test-support.ts";
import { from } from "../../processes/Process.test-support.ts";
import { type Policy, type Supervision, SupervisorMsg, supervisor } from "./supervisor.ts";

const SEED = 119120;

const RUNS = 600;

const NAME = "counter:1";

const BUILD = "build-a";

const POLICY: Policy = {
  maxDeliveries: 32,
  intensity: 32,
  periodMs: 1_000_000,
  backoff: { minMs: 1, maxMs: 1, resetAfterMs: 1 },
};

type Begin = typeof SupervisorMsg.cases.begin.Type;

const apply = (model: Supervision, msg: SupervisorMsg): Supervision => applyCell(supervisor, model, msg)[0];

const boot = (process: string): Supervision =>
  supervisor.init(null, { policy: POLICY, process, name: NAME, build: BUILD, at: 0 })[0];

/** The seq of the open attempt, or 0 when the journal holds none. */
const openSeq = (model: Supervision): number => {
  const j = model.journal;

  return j._tag === "checking" || j._tag === "stepping" ? j.attempt.seq : 0;
};

/** An idle model on `process`, after `cycles` saved steps that finished, so `seq` is the reducer's own. */
const idleAfter = (process: string, cycles: number): Supervision => {
  let model = boot(process);

  for (let i = 0; i < cycles; i++) {
    model = apply(
      model,
      SupervisorMsg.cases.begin.make({ process, letter: `${process}/cycle${i}`, build: BUILD, phase: "saved", at: i }),
    );
    model = apply(model, SupervisorMsg.cases.finished.make({ seq: openSeq(model) }));
  }

  return model;
};

/** The begin under test: half the draws carry the letter `booted` sends, half any letter. */
const begins = (phase: "fresh" | "saved") =>
  fc
    .record({
      process: fcProcessIds,
      cycles: fc.integer({ min: 0, max: 5 }),
      init: fc.boolean(),
      text: fc.string({ minLength: 1, maxLength: 40 }),
      build: fc.string({ minLength: 1, maxLength: 40 }),
      at: fc.integer({ min: 0, max: 1_000_000_000 }),
    })
    .map(({ process, cycles, init, text, build, at }) => ({
      cycles,
      msg: SupervisorMsg.cases.begin.make({ process, letter: init ? `${process}/init` : text, build, phase, at }),
    }));

/** A letter other than the begin's, for the attempt already open. */
const otherLetter = (msg: Begin): string => `${msg.letter}~other`;

type Case = { readonly name: string; readonly model: Supervision; readonly msg: Begin };

/** (a) idle on the begin's process, phase saved: taken, stepping. What `booted` relies on. */
const caseA = begins("saved").map(({ cycles, msg }): Case => ({
  name: "a",
  model: idleAfter(msg.process, cycles),
  msg,
}));

/** (b) idle on the begin's process, phase fresh: taken, checking. */
const caseB = begins("fresh").map(({ cycles, msg }): Case => ({
  name: "b",
  model: idleAfter(msg.process, cycles),
  msg,
}));

/** (c) idle on another process: passes the idle check, refused at the process check. */
const caseC = fc
  .tuple(begins("saved"), fcProcessIds)
  .filter(([{ msg }, other]) => other !== msg.process)
  .map(([{ cycles, msg }, other]): Case => ({ name: "c", model: idleAfter(other, cycles), msg }));

/** (d) stepping on the same process for another letter: the ticket's exact worry. Refused. */
const caseD = begins("saved").map(({ cycles, msg }): Case => {
  const model = apply(
    idleAfter(msg.process, cycles),
    SupervisorMsg.cases.begin.make({ ...msg, letter: otherLetter(msg), phase: "saved" }),
  );

  return { name: "d", model, msg };
});

/** (e) checking on the same process for another letter. Refused. */
const caseE = begins("saved").map(({ cycles, msg }): Case => {
  const model = apply(
    idleAfter(msg.process, cycles),
    SupervisorMsg.cases.begin.make({ ...msg, letter: otherLetter(msg), phase: "fresh" }),
  );

  return { name: "e", model, msg };
});

/** (f) a journal that is no longer work: (d)'s model after its attempt threw. Refused. */
const caseF = begins("saved").map(({ cycles, msg }): Case => {
  const stepping = apply(
    idleAfter(msg.process, cycles),
    SupervisorMsg.cases.begin.make({ ...msg, letter: otherLetter(msg), phase: "saved" }),
  );
  const model = apply(
    stepping,
    SupervisorMsg.cases.threw.make({
      seq: openSeq(stepping),
      error: "TypeError",
      reason: { _tag: "crashed", phase: "saved_letter", error: "TypeError" },
      from: from(),
    }),
  );

  return { name: "f", model, msg };
});

const cases = fc.oneof(caseA, caseB, caseC, caseD, caseE, caseF);

it("T2928 J14: a begin the journal takes opens exactly its own attempt; one it refuses leaves the same model", () => {
  const reached = new Set<string>();

  fc.assert(
    fc.property(cases, ({ name, model, msg }) => {
      reached.add(name);
      const before = model.journal;
      const next = apply(model, msg);
      const takes = before._tag === "idle" && before.process === msg.process;

      if (!takes) {
        expect(next, `${name}: a refused begin is the same object, so complete fails`).toBe(model);
        return;
      }

      // The oracle is built from the begin msg, never from the reducer.
      const { _tag: _t, ...fields } = msg;
      const attempt = { ...fields, seq: model.seq + 1 };
      expect(next.journal, `${name}: the attempt is the begin's own`).toEqual(
        msg.phase === "fresh" ? { _tag: "checking", attempt } : { _tag: "stepping", attempt },
      );
      expect(next.seq).toBe(model.seq + 1);
    }),
    { seed: SEED, numRuns: RUNS },
  );

  expect(reached).toEqual(new Set(["a", "b", "c", "d", "e", "f"]));
});
