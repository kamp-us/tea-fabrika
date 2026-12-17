// The runner's recovery journal, fabrika/ (P34c slice 2): one saved tea machine. Its `journal` names the
// one unfinished job; the runner performs it and sends the completion Msg only after the write
// succeeds. Nothing here reads a clock, a store or a service (0037, 0046).
import { Machine } from "@demlik/tea/effect";
import { Schema } from "effect";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";

import { ExitReason } from "../../processes/ExitReason.ts";
import { From } from "../../processes/Mailbox.ts";
import {
  canRestart,
  RESTART,
  type RestartReason,
  Start,
  StartAgain,
} from "../../processes/Process.ts";
import { ProcessId } from "../../ProcessId.ts";
import { Checkpoint } from "../ProcessStore.ts";
import { crashWord } from "./exitReason.ts";
import {
  AttemptFields,
  Count,
  Deliveries,
  Failure,
  Millis,
  Observation,
  Phase,
  Policy,
  Receipt,
  Text,
} from "./recovery.ts";
import { Reply } from "./reply.ts";

/** @internal */
export { Policy, RESTART };

/** @internal */
export const defaultPolicy: Policy = {
  maxDeliveries: 3,
  intensity: 5,
  periodMs: 5000,
  backoff: { minMs: 100, maxMs: 800, resetAfterMs: 5000 },
};

const Attempt = Schema.Struct({ ...AttemptFields, phase: Phase, at: Millis });

/** @internal The failure an attempt's throw becomes: fresh or saved, as the attempt began. */
export const capture = (attempt: typeof Attempt.Type, error: string): Failure => {
  const { phase, at: _at, ...fields } = attempt;

  return (phase === "fresh" ? Failure.cases.fresh : Failure.cases.saved).make({ ...fields, error });
};

const FreshAttempt = Schema.Struct({ ...Attempt.fields, phase: Schema.Literal("fresh") });

const RestartRequest = Schema.Struct({ id: Text, build: Text });

const DownRecord = Schema.Struct({
  process: ProcessId,
  reason: Text,
  crashes: Count,
  until: Millis,
});

const CrashPhase = ExitReason.cases.crashed.fields.phase;

/** @internal The record a supervisor makes when it trips the brake, not the saved journal's decoder. */
export const NewDown = DownRecord.mapFields((fields) => ({ ...fields, reason: CrashPhase }));

/** Why a process is being replaced: a captured crash, or a person's restart request. */
const Origin = Schema.TaggedUnion({
  crash: { failure: Failure, reason: ExitReason },
  manual: { request: RestartRequest },
});

export type Origin = typeof Origin.Type;

const StartTiming = Schema.TaggedUnion({ immediate: {}, scheduled: { until: Millis } });

const CodeChange = Schema.Struct({
  process: ProcessId,
  load: Text,
  program: Text,
  was: Text,
  checkpoint: Checkpoint,
  from: Schema.Int,
  ran: Schema.Array(Text),
  origin: From,
  pos: Millis,
  view: Schema.Json,
  wake: Schema.NullOr(Millis),
  maxDeliveries: Schema.NullOr(Deliveries),
}).check(
  Schema.makeFilter(
    (change) =>
      (change.was !== change.checkpoint.saved.build &&
        change.from <= change.checkpoint.saved.v &&
        change.checkpoint.turn === null &&
        change.origin.build === change.checkpoint.saved.build) ||
      "a prepared swap keeps a new checkpoint and its build's origin",
  ),
);

/** @internal */
export const Journal = Schema.TaggedUnion({
  idle: { process: ProcessId },
  checking: { attempt: FreshAttempt },
  stepping: { attempt: Attempt },
  swapping: { change: CodeChange },
  writing_reply: { attempt: FreshAttempt, reply: Reply },
  clearing_attempt: { attempt: Attempt },
  writing_dead: { failure: Failure.cases.fresh, reason: ExitReason, from: From },
  writing_exit: { process: ProcessId, origin: Origin, from: From },
  writing_down: { recovery: DownRecord, origin: Origin, from: From },
  waiting_recovery: { recovery: DownRecord, origin: Origin },
  waiting_start: { request: Start.cases.again, origin: Origin, timing: StartTiming, from: From },
  checkpointing: { after: ProcessId, process: ProcessId, origin: Origin },
});

/** The journal subsets read more than once, here or in the runner, each the union's own guard. */
export const idle = Journal.isAnyOf(["idle"]);
export const checking = Journal.isAnyOf(["checking"]);
export const stepping = Journal.isAnyOf(["stepping"]);
export const swapping = Journal.isAnyOf(["swapping"]);
/** An open attempt: a fresh letter being checked, or a step running. */
export const attempting = Journal.isAnyOf(["checking", "stepping"]);

/** A crash origin names the process its journal replaces; a person's restart names none here. */
const replaces = (origin: Origin, replaced: string): boolean | string =>
  Origin.match(origin, {
    crash: ({ failure }) =>
      failure.process === replaced || "a crash origin names the process it replaces",
    manual: () => true,
  });

/** @internal */
export const Supervision = Schema.Struct({
  v: Schema.Literal(2),
  name: Text,
  policy: Policy,
  seq: Millis,
  journal: Journal,
  build: Text,
  restarts: Schema.Array(Millis),
  observations: Schema.Array(Observation),
  receipts: Schema.Array(Receipt),
  /** The program's own delivery limit, from its declaration. It wins over the policy's. */
  maxDeliveries: Schema.optionalKey(Deliveries),
  crashes: Millis,
  healthyAt: Millis,
  /** Completed person restarts, so a repeated request completes once. */
  requests: Schema.Array(Schema.Struct({ id: Text, build: Text, process: ProcessId })),
}).check(
  Schema.makeFilter((s) =>
    Journal.match(s.journal, {
      idle: () => true,
      checking: () => true,
      stepping: (j) =>
        j.attempt.phase !== "fresh" ||
        Arr.some(s.receipts, (r) => r.letter === j.attempt.letter && r.input !== null) ||
        "fresh stepping keeps its admitted input",
      swapping: (j) => s.build === j.change.was || "an unfinished swap keeps the previous build",
      writing_reply: () => true,
      clearing_attempt: () => true,
      // Dead work names its exact fresh failure, so its terminal receipt must be that letter's own.
      writing_dead: (j) =>
        Arr.some(
          s.receipts,
          (r) =>
            r.letter === j.failure.letter && r.process === j.failure.process && r.result !== null,
        ) || "dead work keeps its terminal receipt",
      writing_exit: (j) => replaces(j.origin, j.process),
      writing_down: (j) => replaces(j.origin, j.recovery.process),
      waiting_recovery: (j) => replaces(j.origin, j.recovery.process),
      // A person's restart starts with its own saved request ID and build.
      waiting_start: (j) =>
        Origin.match(j.origin, {
          crash: () => replaces(j.origin, j.request.after),
          manual: ({ request }) =>
            (j.request.id === request.id && j.request.code.hash === request.build) ||
            "a person's restart starts with its saved request",
        }),
      checkpointing: (j) =>
        j.after === j.process
          ? "a checkpoint's successor is not its predecessor"
          : replaces(j.origin, j.after),
    }),
  ),
);

/** @internal */
export type Supervision = typeof Supervision.Type;

/** @internal Which delivery limit wins: the program's own, else the policy's. */
export const deliveryLimit = (s: Supervision): number => s.maxDeliveries ?? s.policy.maxDeliveries;

/** @internal The supervisor's Msgs, each made with `SupervisorMsg.cases.<name>.make`. */
export const SupervisorMsg = Schema.TaggedUnion({
  swapped: { process: ProcessId, build: Text },
  swap_prepared: { change: CodeChange },
  swap_completed: { load: Text },
  received: { receipt: Receipt },
  compacted: { letter: Text, digest: Text },
  limited: { maxDeliveries: Schema.NullOr(Deliveries) },
  begin: { process: ProcessId, letter: Text, build: Text, phase: Attempt.fields.phase, at: Millis },
  admitted: { seq: Count, receipt: Receipt },
  refused: { seq: Count, reply: Reply },
  reply_written: { seq: Count },
  abandoned: { seq: Count },
  attempt_cleared: { seq: Count },
  check_threw: { seq: Count, receipt: Receipt, error: Text, reason: ExitReason, from: From },
  finished: { seq: Count },
  threw: { seq: Count, error: Text, reason: ExitReason, from: From },
  interrupted: {
    process: ProcessId,
    letter: Text,
    build: Text,
    reason: ExitReason,
    from: From,
    at: Millis,
  },
  dead_written: { seq: Count },
  exit_written: { process: ProcessId, restarts: Schema.Array(Millis), at: Millis, program: Text },
  down_written: { process: ProcessId },
  due: { at: Millis, program: Text, from: From },
  started: { id: Text, process: ProcessId, at: Millis },
  checkpointed: {
    after: ProcessId,
    process: ProcessId,
    restarts: Schema.Array(Millis),
    at: Millis,
  },
  adopted: { process: ProcessId, build: Text, restarts: Schema.Array(Millis) },
  restart_requested: {
    id: Text,
    build: Text,
    live: Schema.Boolean,
    process: ProcessId,
    program: Text,
    from: From,
  },
  healthy: { at: Millis },
});

/** @internal */
export type SupervisorMsg = typeof SupervisorMsg.Type;

type Ctx = {
  readonly policy: Policy;
  readonly process: string;
  readonly name: string;
  readonly build: string;
  readonly at: number;
};

const DEAD = Schema.TaggedStruct("refused", { reason: Schema.Literal("dead") }).make({
  reason: "dead",
});

const unchanged = (s: Supervision) => [s, []] as const;

const crashReason = (failure: Failure): typeof CrashPhase.Type =>
  Failure.match(failure, {
    saved: () => crashWord("saved"),
    fresh: () => crashWord("fresh"),
    interrupted: (): "interrupted" => "interrupted",
  });

/** The successor's start request, after the process that ended. */
const again = (
  s: Supervision,
  id: string,
  after: string,
  reason: typeof RestartReason.Type,
  code: { program: string; hash: string },
) => StartAgain.make({ id, name: s.name, after, reason, code });

/** A captured crash's exit, still to write. */
const exiting = (failure: Failure, reason: ExitReason, from: From) =>
  Journal.cases.writing_exit.make({
    process: failure.process,
    origin: Origin.cases.crash.make({ failure, reason }),
    from,
  });

/** One captured failure: its observation and its crash, counted once. */
const observe = (
  s: Supervision,
  failure: Failure,
  seen: typeof Observation.Type,
  journal: Supervision["journal"],
): Supervision => ({
  ...s,
  seq: Math.max(s.seq, failure.seq),
  crashes: s.crashes + 1,
  observations: [...s.observations, seen],
  journal,
});

/** The process a waiting recovery replaces, which a live successor may be adopted for. */
const waitingFor = (j: Supervision["journal"]): { after: string; origin: Origin } | null =>
  Journal.matchOrElse(
    j,
    {
      writing_down: ({ recovery, origin }) => ({ after: recovery.process, origin }),
      waiting_recovery: ({ recovery, origin }) => ({ after: recovery.process, origin }),
      waiting_start: ({ request, origin, timing }) =>
        StartTiming.match(timing, {
          scheduled: () => ({ after: request.after, origin }),
          immediate: () => null,
        }),
    },
    () => null,
  );

/** Check and update failures share one observation and delivery charge. */
const failed = (
  s: Supervision,
  attempt: typeof Attempt.Type,
  error: string,
  reason: ExitReason,
  from: From,
): ReturnType<typeof unchanged> => {
  const failure = capture(attempt, error);
  const { seq, process, letter, phase, at } = attempt;
  const seen = { seq, process, letter, phase, error, at };

  if (!Failure.isAnyOf(["fresh"])(failure)) {
    return [observe(s, failure, seen, exiting(failure, reason, from)), []];
  }

  const old = Option.getOrUndefined(Arr.findFirst(s.receipts, (r) => r.letter === failure.letter));

  if (old === undefined) {
    return unchanged(s);
  }

  // Observation and the fresh delivery's charge change together, in one saved step.
  const errors = [...old.errors, error];
  const terminal = errors.length >= deliveryLimit(s);

  const receipt = {
    ...old,
    errors,
    tries: errors.length,
    process: failure.process,
    result: terminal ? DEAD : null,
  };

  const journal = terminal
    ? Journal.cases.writing_dead.make({ failure, reason, from })
    : exiting(failure, reason, from);

  return [
    {
      ...observe(s, failure, seen, journal),
      receipts: Arr.map(s.receipts, (r) => (r.letter === failure.letter ? receipt : r)),
    },
    [],
  ];
};

/** @internal */
export const supervisor = Machine.make({
  model: Supervision,
  msg: SupervisorMsg,
  cmds: [],
  // SAFETY: `types` only carries the Ctx type; tea never reads this value at run time.
  types: { ctx: {} as Ctx },
  init: (saved, ctx) => [
    saved ??
      Supervision.make({
        v: 2,
        name: ctx.name,
        policy: Schema.decodeUnknownSync(Policy)(ctx.policy),
        seq: 0,
        journal: Journal.cases.idle.make({ process: ctx.process }),
        build: ctx.build,
        restarts: [],
        observations: [],
        receipts: [],
        crashes: 0,
        healthyAt: ctx.at,
        requests: [],
      }),
    [],
  ],
  update: {
    swap_prepared: (s, m) =>
      idle(s.journal) && s.journal.process === m.change.process && s.build === m.change.was
        ? [{ ...s, journal: Journal.cases.swapping.make({ change: m.change }) }, []]
        : unchanged(s),
    swap_completed: (s, m) => {
      if (!swapping(s.journal) || s.journal.change.load !== m.load) {
        return unchanged(s);
      }

      const { change } = s.journal;
      const { maxDeliveries: _limit, ...kept } = s;

      return [
        {
          ...kept,
          build: change.checkpoint.saved.build,
          journal: Journal.cases.idle.make({ process: change.process }),
          ...(change.maxDeliveries === null ? {} : { maxDeliveries: change.maxDeliveries }),
        },
        [],
      ];
    },
    /** A load's build. The machine owns the skip: only an idle journal moves, and a build it already holds changes nothing. */
    swapped: (s, m) =>
      idle(s.journal) && s.journal.process === m.process && s.build !== m.build
        ? [{ ...s, build: m.build }, []]
        : unchanged(s),
    received: (s, m) =>
      Arr.some(s.receipts, (r) => r.letter === m.receipt.letter)
        ? unchanged(s)
        : [{ ...s, receipts: [...s.receipts, m.receipt] }, []],
    compacted: (s, m) =>
      Arr.some(s.receipts, (r) => r.letter === m.letter && r.tries === 0 && r.input !== null)
        ? [
            {
              ...s,
              receipts: Arr.map(s.receipts, (r) =>
                r.letter === m.letter && r.tries === 0
                  ? { ...r, input: null, digest: m.digest }
                  : r,
              ),
            },
            [],
          ]
        : unchanged(s),
    /** A load's program limit. It changes only while the journal is idle: open work keeps the limit it was charged by. */
    limited: (s, m) => {
      if (!idle(s.journal) || (s.maxDeliveries ?? null) === m.maxDeliveries) {
        return unchanged(s);
      }

      const { maxDeliveries: _old, ...rest } = s;

      return [m.maxDeliveries === null ? rest : { ...rest, maxDeliveries: m.maxDeliveries }, []];
    },
    begin: (s, m) => {
      if (!idle(s.journal) || s.journal.process !== m.process) {
        return unchanged(s);
      }

      const { _tag: _type, ...fields } = m;
      const attempt = { ...fields, seq: s.seq + 1 };

      const journal =
        m.phase === "fresh"
          ? Journal.cases.checking.make({
              attempt: FreshAttempt.make({ ...attempt, phase: "fresh" }),
            })
          : Journal.cases.stepping.make({ attempt });

      return [{ ...s, seq: attempt.seq, journal }, []];
    },
    admitted: (s, m) => {
      const j = s.journal;

      if (
        !checking(j) ||
        j.attempt.seq !== m.seq ||
        j.attempt.letter !== m.receipt.letter ||
        m.receipt.input === null
      ) {
        return unchanged(s);
      }

      const receipts = Arr.some(s.receipts, (r) => r.letter === m.receipt.letter)
        ? s.receipts
        : [...s.receipts, m.receipt];

      return [{ ...s, receipts, journal: Journal.cases.stepping.make({ attempt: j.attempt }) }, []];
    },
    refused: (s, m) => {
      const j = s.journal;

      return checking(j) &&
        j.attempt.seq === m.seq &&
        m.reply.id === j.attempt.letter &&
        m.reply.name === s.name
        ? [
            {
              ...s,
              journal: Journal.cases.writing_reply.make({ attempt: j.attempt, reply: m.reply }),
            },
            [],
          ]
        : unchanged(s);
    },
    reply_written: (s, m) =>
      Journal.isAnyOf(["writing_reply"])(s.journal) && s.journal.attempt.seq === m.seq
        ? [{ ...s, journal: Journal.cases.idle.make({ process: s.journal.attempt.process }) }, []]
        : unchanged(s),
    abandoned: (s, m) => {
      const j = s.journal;

      return attempting(j) && j.attempt.seq === m.seq
        ? [{ ...s, journal: Journal.cases.clearing_attempt.make({ attempt: j.attempt }) }, []]
        : unchanged(s);
    },
    attempt_cleared: (s, m) =>
      Journal.isAnyOf(["clearing_attempt"])(s.journal) && s.journal.attempt.seq === m.seq
        ? [{ ...s, journal: Journal.cases.idle.make({ process: s.journal.attempt.process }) }, []]
        : unchanged(s),
    check_threw: (s, m) => {
      const j = s.journal;

      if (
        !checking(j) ||
        j.attempt.seq !== m.seq ||
        m.receipt.letter !== j.attempt.letter ||
        m.receipt.input === null
      ) {
        return unchanged(s);
      }

      const receipts = Arr.some(s.receipts, (r) => r.letter === m.receipt.letter)
        ? s.receipts
        : [...s.receipts, m.receipt];

      return failed({ ...s, receipts }, j.attempt, m.error, m.reason, m.from);
    },
    finished: (s, m) =>
      stepping(s.journal) && s.journal.attempt.seq === m.seq
        ? [{ ...s, journal: Journal.cases.idle.make({ process: s.journal.attempt.process }) }, []]
        : unchanged(s),
    threw: (s, m) => {
      if (!stepping(s.journal) || s.journal.attempt.seq !== m.seq) {
        return unchanged(s);
      }

      return failed(s, s.journal.attempt, m.error, m.reason, m.from);
    },
    interrupted: (s, m) => {
      const j = s.journal;

      // The saved attempt's identity wins; an activity marker alone gets the next sequence.
      const attempt =
        attempting(j) && j.attempt.process === m.process
          ? j.attempt
          : idle(j) && j.process === m.process
            ? { process: m.process, letter: m.letter, build: m.build, seq: s.seq + 1, at: m.at }
            : null;

      if (attempt === null) {
        return unchanged(s);
      }

      const { process, letter, build, seq } = attempt;
      const failure = Failure.cases.interrupted.make({ process, letter, build, seq });
      const seen = { seq, process, letter, phase: "interrupted" as const, at: attempt.at };

      return [observe(s, failure, seen, exiting(failure, m.reason, m.from)), []];
    },
    dead_written: (s, m) =>
      Journal.isAnyOf(["writing_dead"])(s.journal) && s.journal.failure.seq === m.seq
        ? [{ ...s, journal: exiting(s.journal.failure, s.journal.reason, s.journal.from) }, []]
        : unchanged(s),
    exit_written: (s, m) => {
      const j = s.journal;

      if (!Journal.isAnyOf(["writing_exit"])(j) || j.process !== m.process) {
        return unchanged(s);
      }

      const { from } = j;

      const journal = Origin.match(j.origin, {
        // A person's restart starts its successor at once, on the build it asked for.
        manual: (origin) => {
          const { id, build } = origin.request;
          const request = again(s, id, m.process, RESTART, { program: m.program, hash: build });
          const timing = StartTiming.cases.immediate.make({});

          return Journal.cases.waiting_start.make({ request, origin, timing, from });
        },
        crash: (origin) => {
          const crashes = Math.max(s.crashes, 1);
          const wait = Math.min(
            s.policy.backoff.minMs * 2 ** Math.min(crashes - 1, 53),
            s.policy.backoff.maxMs,
          );
          const until = m.at + wait;
          const reason = crashReason(origin.failure);

          // Inside the restart budget the successor waits its backoff, and nothing goes down.
          if (canRestart(m.restarts, until, s.policy.periodMs, s.policy.intensity)) {
            const request = again(s, `recover:${m.process}:${s.seq}`, m.process, reason, {
              program: m.program,
              hash: s.build,
            });

            const timing = StartTiming.cases.scheduled.make({ until });

            return Journal.cases.waiting_start.make({ request, origin, timing, from });
          }

          // The brake: N crashes in T. Down waits until the window has room again.
          const times = Arr.sort(
            Arr.filter(m.restarts, (at) => at >= until - s.policy.periodMs),
            Order.Number,
          );

          const edge = times[times.length - s.policy.intensity];
          const held = edge === undefined ? until : Math.max(until, edge + s.policy.periodMs + 1);
          const recovery = NewDown.make({ process: m.process, reason, crashes, until: held });

          return Journal.cases.writing_down.make({ recovery, origin, from });
        },
      });

      return [{ ...s, restarts: m.restarts, journal }, []];
    },
    down_written: (s, m) =>
      Journal.isAnyOf(["writing_down"])(s.journal) && s.journal.recovery.process === m.process
        ? [
            {
              ...s,
              journal: Journal.cases.waiting_recovery.make({
                recovery: s.journal.recovery,
                origin: s.journal.origin,
              }),
            },
            [],
          ]
        : unchanged(s),
    due: (s, m) => {
      const j = s.journal;

      if (!Journal.isAnyOf(["waiting_recovery"])(j) || m.at < j.recovery.until) {
        return unchanged(s);
      }

      const { process, reason, until } = j.recovery;
      // This continues saved work, whose reason can be any text the journal accepted.
      const request = Start.cases.again.make({
        id: `recover:${process}:${s.seq}`,
        name: s.name,
        after: process,
        reason,
        code: { program: m.program, hash: s.build },
      });
      const timing = StartTiming.cases.scheduled.make({ until });

      return [
        {
          ...s,
          journal: Journal.cases.waiting_start.make({
            request,
            origin: j.origin,
            timing,
            from: m.from,
          }),
        },
        [],
      ];
    },
    started: (s, m) => {
      const j = s.journal;

      if (
        !Journal.isAnyOf(["waiting_start"])(j) ||
        j.request.id !== m.id ||
        StartTiming.match(j.timing, {
          scheduled: ({ until }) => m.at < until,
          immediate: () => false,
        })
      ) {
        return unchanged(s);
      }

      return [
        {
          ...s,
          journal: Journal.cases.checkpointing.make({
            after: j.request.after,
            process: m.process,
            origin: j.origin,
          }),
        },
        [],
      ];
    },
    checkpointed: (s, m) => {
      const j = s.journal;

      if (
        !Journal.isAnyOf(["checkpointing"])(j) ||
        j.after !== m.after ||
        j.process !== m.process
      ) {
        return unchanged(s);
      }

      // A person's request is completed with the restart history that records its successor.
      const manual = Origin.match(j.origin, {
        manual: ({ request }) => request,
        crash: () => null,
      });

      return [
        {
          ...s,
          journal: Journal.cases.idle.make({ process: m.process }),
          build: manual?.build ?? s.build,
          restarts: m.restarts,
          healthyAt: m.at,
          requests:
            manual === null ? s.requests : [...s.requests, { ...manual, process: m.process }],
        },
        [],
      ];
    },
    adopted: (s, m) => {
      const waiting = waitingFor(s.journal);

      if (waiting === null || waiting.after === m.process) {
        return unchanged(s);
      }

      const journal = Journal.cases.checkpointing.make({ ...waiting, process: m.process });

      return [{ ...s, journal, build: m.build, restarts: m.restarts }, []];
    },
    restart_requested: (s, m) => {
      const j = s.journal;
      const settled = idle(j) || (waitingFor(j) !== null && !Journal.isAnyOf(["writing_down"])(j));

      if (!settled || Arr.some(s.requests, (r) => r.id === m.id)) {
        return unchanged(s);
      }

      const origin = Origin.cases.manual.make({ request: { id: m.id, build: m.build } });

      const journal = m.live
        ? Journal.cases.writing_exit.make({ process: m.process, origin, from: m.from })
        : Journal.cases.waiting_start.make({
            request: again(s, m.id, m.process, RESTART, { program: m.program, hash: m.build }),
            origin,
            timing: StartTiming.cases.immediate.make({}),
            from: m.from,
          });

      return [{ ...s, journal }, []];
    },
    healthy: (s, m) =>
      idle(s.journal) && m.at - s.healthyAt >= s.policy.backoff.resetAfterMs
        ? [{ ...s, crashes: 0, healthyAt: m.at }, []]
        : unchanged(s),
  },
});
