// Ticket 2928, fabrika/: a begin the journal takes opens exactly its own attempt, and one it refuses
// answers the same model. The runner's `booted` rests on this: after `complete(begin)` the journal
// is stepping on the begin's own letter, so it checks no letter again. Law J14 of the plan, on the
// real `supervisor` init and reducer.
import { applyCell } from "@demlik/tea";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import * as fc from "fast-check";

import { fcProcessIds } from "../../Id.test-support.ts";
import { InputId } from "../../Id.ts";
import { from, W, X } from "../../processes/Process.test-support.ts";
import { type Policy, type Supervision, SupervisorMsg, supervisor } from "./supervisor.ts";

const SEED = 119120;

const RUNS = 1000;

const NAME = "counter:1";

const PROGRAM = "counter";

const BUILD = "build-a";

/** A policy whose brake trips only when an exit brings a full window of restarts. */
const POLICY: Policy = {
  maxDeliveries: 32,
  intensity: 32,
  periodMs: 1_000_000,
  backoff: { minMs: 1, maxMs: 1, resetAfterMs: 1 },
};

/** Every journal case that is not idle: a begin must refuse each one. */
const BUSY = [
  "checking",
  "stepping",
  "swapping",
  "writing_reply",
  "clearing_attempt",
  "writing_dead",
  "writing_exit",
  "writing_down",
  "waiting_recovery",
  "waiting_start",
  "checkpointing",
] as const;

type Busy = (typeof BUSY)[number];

type Begin = typeof SupervisorMsg.cases.begin.Type;

const apply = (model: Supervision, msg: SupervisorMsg): Supervision =>
  applyCell(supervisor, model, msg)[0];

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
      SupervisorMsg.cases.begin.make({
        process,
        letter: `${process}/cycle${i}`,
        build: BUILD,
        phase: "saved",
        at: i,
      }),
    );
    model = apply(model, SupervisorMsg.cases.finished.make({ seq: openSeq(model) }));
  }

  return model;
};

const receiptFor = (letter: string, process: string) => ({
  letter,
  input: { id: letter, m: { _tag: "poison", key: letter } },
  digest: `sha256:${letter}`,
  errors: [],
  tries: 0,
  result: null,
  process,
});

const crashed = (phase: "step" | "saved_letter") => ({
  _tag: "crashed" as const,
  phase,
  error: "TypeError",
});

const opened = (
  model: Supervision,
  process: string,
  letter: string,
  phase: "fresh" | "saved",
): Supervision =>
  apply(model, SupervisorMsg.cases.begin.make({ process, letter, build: BUILD, phase, at: 0 }));

/** A saved attempt that threw: the exit is being written. */
const exiting = (model: Supervision, process: string, letter: string): Supervision => {
  const stepping = opened(model, process, letter, "saved");

  return apply(
    stepping,
    SupervisorMsg.cases.threw.make({
      seq: openSeq(stepping),
      error: "TypeError",
      reason: crashed("saved_letter"),
      from: from(),
    }),
  );
};

/** The exit is written: with no restarts the successor waits; with a full window the process goes down. */
const exited = (model: Supervision, process: string, letter: string, full: boolean): Supervision =>
  apply(
    exiting(model, process, letter),
    SupervisorMsg.cases.exit_written.make({
      process,
      restarts: full ? Array.from({ length: POLICY.intensity }, () => 0) : [],
      at: 0,
      program: PROGRAM,
    }),
  );

/** Drives the idle `model` on `process`, with the real reducer, until its journal is `tag`. */
const busy = (model: Supervision, tag: Busy, process: string, letter: string): Supervision => {
  switch (tag) {
    case "checking":
      return opened(model, process, letter, "fresh");
    case "stepping":
      return opened(model, process, letter, "saved");
    case "swapping":
      return apply(
        model,
        SupervisorMsg.cases.swap_prepared.make({
          change: {
            process,
            load: "load-1",
            program: PROGRAM,
            was: model.build,
            checkpoint: {
              saved: { v: 1, build: "build-b", model: null, after: 0 },
              turn: null,
              cmds: [],
            },
            from: 1,
            ran: [],
            origin: from({ build: "build-b" }),
            pos: 0,
            view: null,
            wake: null,
            maxDeliveries: null,
          },
        }),
      );
    case "writing_reply": {
      const checking = opened(model, process, letter, "fresh");

      return apply(
        checking,
        SupervisorMsg.cases.refused.make({
          seq: openSeq(checking),
          reply: {
            name: NAME,
            id: letter,
            parent: Schema.decodeUnknownSync(InputId)("input_0000000000e008000000000001"),
            by: "SHA256:brain",
            for: "person_01m6v5270hf3c8x2q7w9z4k5mn",
            digest: `sha256:${letter}`,
            answer: { _tag: "refused", reason: "no" },
          },
        }),
      );
    }
    case "clearing_attempt": {
      const stepping = opened(model, process, letter, "saved");

      return apply(stepping, SupervisorMsg.cases.abandoned.make({ seq: openSeq(stepping) }));
    }
    case "writing_dead": {
      const limited = apply(model, SupervisorMsg.cases.limited.make({ maxDeliveries: 1 }));
      const received = apply(
        limited,
        SupervisorMsg.cases.received.make({ receipt: receiptFor(letter, process) }),
      );
      const checking = opened(received, process, letter, "fresh");

      return apply(
        checking,
        SupervisorMsg.cases.check_threw.make({
          seq: openSeq(checking),
          receipt: receiptFor(letter, process),
          error: "TypeError",
          reason: crashed("step"),
          from: from(),
        }),
      );
    }
    case "writing_exit":
      return exiting(model, process, letter);
    case "writing_down":
      return exited(model, process, letter, true);
    case "waiting_recovery":
      return apply(
        exited(model, process, letter, true),
        SupervisorMsg.cases.down_written.make({ process }),
      );
    case "waiting_start":
      return exited(model, process, letter, false);
    case "checkpointing": {
      const waiting = exited(model, process, letter, false);
      const j = waiting.journal;
      const id = j._tag === "waiting_start" ? j.request.id : "";
      const at = j._tag === "waiting_start" && j.timing._tag === "scheduled" ? j.timing.until : 0;

      return apply(
        waiting,
        SupervisorMsg.cases.started.make({ id, process: process === X ? W : X, at }),
      );
    }
  }
};

/** The begin under test: half the draws carry the letter `booted` sends, half any letter. */
const begins = fc
  .record({
    process: fcProcessIds,
    cycles: fc.integer({ min: 0, max: 5 }),
    init: fc.boolean(),
    text: fc.string({ minLength: 1, maxLength: 40 }),
    build: fc.string({ minLength: 1, maxLength: 40 }),
    phase: fc.constantFrom("fresh" as const, "saved" as const),
    at: fc.integer({ min: 0, max: 1_000_000_000 }),
  })
  .map(({ process, cycles, init, text, build, phase, at }) => ({
    cycles,
    msg: SupervisorMsg.cases.begin.make({
      process,
      letter: init ? `${process}/init` : text,
      build,
      phase,
      at,
    }),
  }));

/** Where the earlier journal sits: on the begin's own process, or on another. */
const where = fc.constantFrom("same" as const, "other" as const);

type Case = { readonly name: string; readonly model: Supervision; readonly msg: Begin };

/** Idle on the begin's process: taken, and `stepping` for a saved begin is what `booted` relies on. */
const taken = begins.map(({ cycles, msg }): Case => ({
  name: `idle/same/${msg.phase}`,
  model: idleAfter(msg.process, cycles),
  msg,
}));

/** Idle on another process: passes the idle check and is refused at the process check. */
const idleOther = fc
  .tuple(begins, fcProcessIds)
  .filter(([{ msg }, other]) => other !== msg.process)
  .map(([{ cycles, msg }, other]): Case => ({
    name: "idle/other",
    model: idleAfter(other, cycles),
    msg,
  }));

/** Every busy journal, its work on the begin's process or another and on a letter other than the begin's. */
const refused = fc
  .tuple(begins, fc.constantFrom(...BUSY), where, fcProcessIds)
  .filter(([{ msg }, , on, other]) => on === "same" || other !== msg.process)
  .map(([{ cycles, msg }, tag, on, other]): Case => {
    const process = on === "same" ? msg.process : other;
    const model = busy(idleAfter(process, cycles), tag, process, `${msg.letter}~other`);

    return { name: `${model.journal._tag}/${on}`, model, msg };
  });

const cases = fc.oneof(taken, idleOther, refused);

const ALL = [
  "idle/same/fresh",
  "idle/same/saved",
  "idle/other",
  ...BUSY.flatMap((tag) => [`${tag}/same`, `${tag}/other`]),
];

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

  // Each journal case was built by the real reducer and drawn, on the begin's process and off it.
  expect([...reached].toSorted()).toEqual(ALL.toSorted());
});
