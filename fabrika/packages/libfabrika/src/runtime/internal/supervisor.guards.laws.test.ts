// Ticket 2957, fabrika/: the supervisor reads its journal through the union's own guards. A guard
// rewrite can break one thing, which Msg each journal state takes, so these laws pin it on the real
// `supervisor` reducer: T2957 L1 (the accept table), L2 (a swapping model keeps its previous build)
// and L3 (a person's restart, start to finish). They hold on today's code and must stay green after it.
// Ticket 2958: the runner sends every load's `swapped` and the machine alone decides whether it moves,
// so T2958 L1 pins that a `swapped` naming the build already held returns the very same model.
// Ticket 2974: the runner reads the journal through the guards `supervisor.ts` exports, so T2974 L1
// pins each named guard to its set of tags, over every journal state the walk reaches.
import { applyCell } from "@demlik/tea";
import { expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Match from "effect/Match";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as fc from "fast-check";

import { InputId } from "../../Id.ts";
import { A, ExitReason, from } from "../../processes/Process.test-support.ts";
import {
  attempting,
  checking,
  idle,
  Journal as JournalUnion,
  stepping,
  Supervision,
  SupervisorMsg,
  supervisor,
  swapping,
} from "./supervisor.ts";
import {
  ctx,
  longTapes,
  PROGRAM,
  pid,
  policies,
  policy,
  receiptFor,
  tapes,
  walk,
} from "./supervisor.walk.test-support.ts";

const SEED = 119120;

const RUNS = 100;

type Model = Supervision;

type Journal = Model["journal"];

/** The Msgs that read the journal. `received` and `compacted` read none, so the table leaves them out. */
type Judged = Exclude<SupervisorMsg["_tag"], "received" | "compacted">;

/** A journal state as the table names it: its tag, with `waiting_start` split by its timing. */
const labelOf = (j: Journal): string =>
  Match.value(j).pipe(
    Match.tag("waiting_start", (j) => `waiting_start ${j.timing._tag}`),
    Match.orElse((j) => j._tag),
  );

const LABELS = [
  "idle",
  "checking",
  "stepping",
  "swapping",
  "writing_reply",
  "clearing_attempt",
  "writing_dead",
  "writing_exit",
  "writing_down",
  "waiting_recovery",
  "waiting_start scheduled",
  "waiting_start immediate",
  "checkpointing",
];

/** The accept table, the law's own oracle: each Msg and the journal states that take it. */
const TAKES: Record<Judged, ReadonlyArray<string>> = {
  swap_prepared: ["idle"],
  swapped: ["idle"],
  limited: ["idle"],
  begin: ["idle"],
  healthy: ["idle"],
  swap_completed: ["swapping"],
  admitted: ["checking"],
  refused: ["checking"],
  check_threw: ["checking"],
  finished: ["stepping"],
  threw: ["stepping"],
  abandoned: ["checking", "stepping"],
  interrupted: ["idle", "checking", "stepping"],
  reply_written: ["writing_reply"],
  attempt_cleared: ["clearing_attempt"],
  dead_written: ["writing_dead"],
  exit_written: ["writing_exit"],
  down_written: ["writing_down"],
  due: ["waiting_recovery"],
  checkpointed: ["checkpointing"],
  started: ["waiting_start scheduled", "waiting_start immediate"],
  adopted: ["writing_down", "waiting_recovery", "waiting_start scheduled"],
  restart_requested: ["idle", "waiting_recovery", "waiting_start scheduled"],
};

/** A process no walk creates: the successor a fitting `started`, `checkpointed` or `adopted` names. */
const SUCCESSOR = pid(8_888_888_888);

/** The envelope a fitting refusal answers. */
const PARENT = Schema.decodeUnknownSync(InputId)("input_0000000000e008000000000001");

const apply = (model: Model, msg: SupervisorMsg): Model => applyCell(supervisor, model, msg)[0];

/** The identity the journal holds: what a Msg must name to be about this work. */
type Identity = {
  readonly process: string;
  readonly seq: number;
  readonly letter: string;
  readonly load: string;
  readonly id: string;
  readonly after: string;
  readonly successor: string;
  readonly until: number;
};

const identityOf = (model: Model): Identity => {
  const none = {
    seq: model.seq,
    letter: "l1",
    load: "load-1",
    id: "start-fresh",
    successor: SUCCESSOR,
    until: 0,
  };

  const attempt = ({
    attempt,
  }: {
    readonly attempt: { process: string; seq: number; letter: string };
  }) => ({
    ...none,
    process: attempt.process,
    after: attempt.process,
    seq: attempt.seq,
    letter: attempt.letter,
  });

  const down = (j: { readonly recovery: { process: string; until: number } }) => ({
    ...none,
    process: j.recovery.process,
    after: j.recovery.process,
    until: j.recovery.until,
  });

  return Match.valueTags(model.journal, {
    idle: (j) => ({ ...none, process: j.process, after: j.process }),
    checking: attempt,
    stepping: attempt,
    writing_reply: attempt,
    clearing_attempt: attempt,
    swapping: (j) => ({
      ...none,
      process: j.change.process,
      after: j.change.process,
      load: j.change.load,
    }),
    writing_dead: (j) => ({
      ...none,
      process: j.failure.process,
      after: j.failure.process,
      seq: j.failure.seq,
      letter: j.failure.letter,
    }),
    writing_exit: (j) => ({ ...none, process: j.process, after: j.process }),
    writing_down: down,
    waiting_recovery: down,
    waiting_start: (j) => ({
      ...none,
      process: j.request.after,
      after: j.request.after,
      id: j.request.id,
      until: Match.valueTags(j.timing, { scheduled: ({ until }) => until, immediate: () => 0 }),
    }),
    checkpointing: (j) => ({ ...none, process: j.after, after: j.after, successor: j.process }),
  });
};

/** Generator (b)'s Msg: a prepared swap from the model's build to a new one, for the given process. */
const swapFor = (model: Model, process: string): SupervisorMsg => {
  const next = `${model.build}+swap`;

  return {
    _tag: "swap_prepared",
    change: {
      process,
      load: "load-1",
      program: PROGRAM,
      was: model.build,
      checkpoint: { saved: { v: 1, build: next, model: {}, after: 0 }, turn: null, cmds: [] },
      from: 1,
      ran: [],
      origin: from({ build: next }),
      pos: 0,
      view: null,
      wake: null,
      maxDeliveries: null,
    },
  };
};

/** Generator (c): one Msg of each kind that names the journal's own work, past every deadline, with
 *  new values. Only the journal state's own check can refuse it. */
const fitting = (model: Model): Record<Judged, SupervisorMsg> => {
  const { process, seq, letter, load, id, after, successor, until } = identityOf(model);
  const at = Math.max(until, model.healthyAt + model.policy.backoff.resetAfterMs);
  const meta = from();
  const reason = ExitReason.cases.crashed.make({ phase: "interrupted" });
  const thrown = ExitReason.cases.crashed.make({ phase: "step", error: "TypeError" });

  return {
    swap_prepared: swapFor(model, process),
    swapped: { _tag: "swapped", process, build: `${model.build}+new` },
    limited: { _tag: "limited", maxDeliveries: model.maxDeliveries === undefined ? 7 : null },
    begin: { _tag: "begin", process, letter, build: model.build, phase: "saved", at },
    healthy: { _tag: "healthy", at },
    swap_completed: { _tag: "swap_completed", load },
    admitted: { _tag: "admitted", seq, receipt: receiptFor(letter, process) },
    refused: {
      _tag: "refused",
      seq,
      reply: {
        name: model.name,
        id: letter,
        parent: PARENT,
        by: meta.by,
        for: meta.for,
        digest: `sha256:${letter}`,
        answer: { _tag: "refused", reason: "changed_elsewhere", now: at },
      },
    },
    check_threw: {
      _tag: "check_threw",
      seq,
      receipt: receiptFor(letter, process),
      error: "TypeError",
      reason: thrown,
      from: meta,
    },
    finished: { _tag: "finished", seq },
    threw: { _tag: "threw", seq, error: "TypeError", reason: thrown, from: meta },
    abandoned: { _tag: "abandoned", seq },
    interrupted: {
      _tag: "interrupted",
      process,
      letter,
      build: model.build,
      reason,
      from: meta,
      at,
    },
    reply_written: { _tag: "reply_written", seq },
    attempt_cleared: { _tag: "attempt_cleared", seq },
    dead_written: { _tag: "dead_written", seq },
    exit_written: { _tag: "exit_written", process, restarts: [], at, program: PROGRAM },
    down_written: { _tag: "down_written", process },
    due: { _tag: "due", at, program: PROGRAM, from: meta },
    checkpointed: { _tag: "checkpointed", after, process: successor, restarts: [], at },
    started: { _tag: "started", id, process: SUCCESSOR, at },
    adopted: { _tag: "adopted", process: SUCCESSOR, build: model.build, restarts: [] },
    restart_requested: {
      _tag: "restart_requested",
      id: "restart-fresh",
      build: `${model.build}+asked`,
      live: true,
      process,
      program: PROGRAM,
      from: meta,
    },
  };
};

const JUDGED = Rec.keys(TAKES);

/** Generator (b): the walk's reached models, with a fitting swap applied to each idle one. */
const statesOf = (reached: ReadonlyArray<Model>): ReadonlyArray<Model> =>
  Arr.flatMap(reached, (model) =>
    Match.value(model.journal).pipe(
      Match.tag("idle", (j) => [model, apply(model, swapFor(model, j.process))]),
      Match.orElse(() => [model]),
    ),
  );

const reachedBy = (p: typeof policy, tape: Parameters<typeof walk>[1]): ReadonlyArray<Model> => {
  const reached: Array<Model> = [];
  walk(p, tape, (_before, _move, after) => reached.push(after), { swaps: true, limits: true });

  return reached;
};

it("T2957 L1: in every journal state, a Msg naming the state's own work changes the model exactly when the accept table says the state takes it; otherwise the very same model comes back", () => {
  const seen = new Set<string>();

  fc.assert(
    fc.property(policies, longTapes, (p, tape) => {
      for (const model of statesOf(reachedBy(p, tape))) {
        const label = labelOf(model.journal);
        seen.add(label);
        const msgs = fitting(model);

        for (const key of JUDGED) {
          const changed = apply(model, msgs[key]) !== model;
          expect(changed, `${key} in ${label}`).toBe(TAKES[key].includes(label));
        }
      }
    }),
    { seed: SEED, numRuns: RUNS },
  );

  for (const label of LABELS) {
    expect(seen.has(label), `the walk reaches ${label}`).toBe(true);
  }
});

const roundTrip = (model: Model): Schema.Json =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(
    JSON.stringify(Schema.encodeSync(Supervision)(model)),
  );

it("T2957 L2: a swapping model decodes only while its build is the change's previous one", () => {
  let checked = 0;

  fc.assert(
    fc.property(policies, longTapes, (p, tape) => {
      for (const model of statesOf(reachedBy(p, tape))) {
        Match.value(model.journal).pipe(
          Match.tag("swapping", () => {
            const raw = roundTrip(model);
            expect(
              Result.isSuccess(Schema.decodeUnknownResult(Supervision)(raw)),
              "the swap as made",
            ).toBe(true);

            // Generator (d): the same saved model, with only its build changed.
            const broken = {
              ...Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Json))(raw),
            };
            broken.build = `${model.build}:other`;
            expect(
              Result.isFailure(Schema.decodeUnknownResult(Supervision)(broken)),
              "a swap whose build moved on",
            ).toBe(true);
            checked++;
          }),
          Match.orElse(() => undefined),
        );
      }
    }),
    { seed: SEED, numRuns: RUNS },
  );

  expect(checked, "some swapping model is checked").toBeGreaterThan(0);
});

/** Generator (e): a person's restart request on a booted idle model. */
const requests = fc.record({
  id: fc.string({ minLength: 1, maxLength: 40 }),
  build: fc.constantFrom("build-0", "build-1", "build-2", "build-3"),
});

it("T2957 L3: a person's restart exits the live process, starts its successor at once on the asked build, then records the request once", () => {
  fc.assert(
    fc.property(requests, ({ id, build }) => {
      const booted = supervisor.init(null, ctx(policy))[0];
      const asked: SupervisorMsg = {
        _tag: "restart_requested",
        id,
        build,
        live: true,
        process: A,
        program: PROGRAM,
        from: from(),
      };

      const exiting = apply(booted, asked);
      expect(exiting.journal).toMatchObject({
        _tag: "writing_exit",
        process: A,
        origin: { _tag: "manual", request: { id, build } },
      });

      const waiting = apply(exiting, {
        _tag: "exit_written",
        process: A,
        restarts: [],
        at: 10,
        program: PROGRAM,
      });
      expect(waiting.journal).toMatchObject({
        _tag: "waiting_start",
        timing: { _tag: "immediate" },
        request: { id, after: A, code: { program: PROGRAM, hash: build } },
      });

      const next = pid(1);
      const started = apply(waiting, { _tag: "started", id, process: next, at: 10 });
      expect(started.journal).toMatchObject({ _tag: "checkpointing", after: A, process: next });

      const done = apply(started, {
        _tag: "checkpointed",
        after: A,
        process: next,
        restarts: [10],
        at: 10,
      });
      expect(done.journal).toEqual({ _tag: "idle", process: next });
      expect(done.build).toBe(build);
      expect(done.requests).toEqual([{ id, build, process: next }]);

      expect(apply(done, { ...asked, process: next }), "the same request again").toBe(done);
    }),
    { seed: SEED, numRuns: RUNS },
  );
});

const SWAP_RUNS = 300;

it("T2958 L1: an own-process `swapped` naming the build the model holds returns the very same model; naming another build while idle moves only the build", () => {
  const seen = new Set<string>();

  fc.assert(
    fc.property(policies, tapes, (p, tape) => {
      walk(
        p,
        tape,
        (before, move, after) => {
          const j = before.journal;

          if (j._tag !== "idle") {
            return;
          }

          // Generator: on every idle journal the walk reaches, its own process naming the build it holds.
          const same: SupervisorMsg = { _tag: "swapped", process: j.process, build: before.build };
          expect(apply(before, same), "a swap to the build already held").toBe(before);
          seen.add("swapped_same");

          if (move.name !== "swapped" || move.msg.process !== j.process) {
            return;
          }

          if (move.msg.build === before.build) {
            expect(after, "the walk's swap to the build already held").toBe(before);
            seen.add("walk_swapped_same");
          } else {
            expect(after, "the walk's swap to another build").toStrictEqual({
              ...before,
              build: move.msg.build,
            });
            seen.add("swapped_moved");
          }
        },
        { swaps: true },
      );
    }),
    { seed: SEED, numRuns: SWAP_RUNS },
  );

  expect([...seen].toSorted(), "the walk reaches each class").toStrictEqual([
    "swapped_moved",
    "swapped_same",
    "walk_swapped_same",
  ]);
});

/** The oracle for T2974 L1: each named guard and the journal tags it accepts. */
const GUARDS: ReadonlyArray<
  readonly [string, (j: Journal) => boolean, ReadonlyArray<Journal["_tag"]>]
> = [
  ["idle", idle, ["idle"]],
  ["checking", checking, ["checking"]],
  ["stepping", stepping, ["stepping"]],
  ["swapping", swapping, ["swapping"]],
  ["attempting", attempting, ["checking", "stepping"]],
];

it("T2974 L1: each named journal guard accepts a journal exactly when its tag is in the guard's set", () => {
  const seen = new Set<string>();

  fc.assert(
    fc.property(policies, longTapes, (p, tape) => {
      // Generator (b): every journal the walk reaches, with a swap made from each idle one.
      for (const model of statesOf(reachedBy(p, tape))) {
        const j = model.journal;
        seen.add(j._tag);

        for (const [name, guard, tags] of GUARDS) {
          expect(guard(j), `${name} on ${j._tag}`).toBe(tags.includes(j._tag));
        }
      }
    }),
    { seed: SEED, numRuns: RUNS },
  );

  expect([...seen].toSorted(), "the walk reaches every journal tag").toStrictEqual(
    Rec.keys(JournalUnion.cases).toSorted(),
  );
});
