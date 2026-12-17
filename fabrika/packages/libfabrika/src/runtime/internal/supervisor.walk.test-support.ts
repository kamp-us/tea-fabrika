// The supervisor walk, fabrika/: a fast-check decision tape folded through the real `supervisor` init
// and reducer, shared by the supervisor laws files. Moved out of `supervisor.laws.test.ts` (ticket 2927).
//
// Test contract (the plan names the Msgs; their fields are fixed here, and the builder follows them):
// `supervisor.ts` exports `supervisor`, its model schema `Supervision` (saved version 2), `Policy` and
// `defaultPolicy`. Ctx stays `{policy, process, name, build, at}`. The model's only control field is
// `journal`, one of `idle`, `checking`, `stepping`, `swapping`, `writing_reply`, `clearing_attempt`,
// `writing_dead`, `writing_exit`, `writing_down`, `waiting_recovery`, `waiting_start` and
// `checkpointing`, with the payloads the plan's sketch gives. Completed person restarts are
// `requests`. Msgs, each with tea's `_tag`:
//   received {receipt}, compacted {letter, digest}
//   limited {maxDeliveries: n | null}: changes the limit only while idle
//   begin {process, letter, build, phase, at}, finished {seq}
//   threw {seq, error, reason, from}, interrupted {process, letter, build, reason, from, at}
//   dead_written {seq}, exit_written {process, restarts, at, program}, down_written {process}
//   due {at, program, from}, started {id, process, at}, checkpointed {after, process, restarts, at}
//   adopted {process, build, restarts}, restart_requested {id, build, live, process, program, from}
//   healthy {at}
//   swapped {process, build} (P15 slice 1): the process took new code while idle
// A completion whose identity does not match the open work changes nothing.
//
// Generator contract: a fast-check decision tape, folded through the current model and a small
// process authority of the fold's own. Each cell picks one of the moves possible now. The oracle is
// the fold's own account (crashes, restart times, receipts, captured attempts), never the reducer.
import { applyCell } from "@demlik/tea";
import * as Arr from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as fc from "fast-check";

import { A, ExitReason, fcErrorClass, from } from "../../processes/Process.test-support.ts";
import { Policy, Supervision, supervisor } from "./supervisor.ts";

/** @internal The key of each Msg, Cmd and answer these laws write or expect, made by a schema.
 *  A law hands over only the fields it reads, so a case holds the key alone. */
export const Tag = Schema.TaggedUnion({
  abandoned: {},
  refused: {},
  admitted: {},
  adopted: {},
  attempt_cleared: {},
  begin: {},
  check_threw: {},
  checkpointed: {},
  compacted: {},
  dead_written: {},
  down_written: {},
  due: {},
  exit_written: {},
  finished: {},
  healthy: {},
  interrupted: {},
  limited: {},
  poison: {},
  received: {},
  reply_written: {},
  restart_requested: {},
  started: {},
  swap_completed: {},
  swapped: {},
  threw: {},
});

/** @internal */
export const NAME = "counter:1";

/** @internal */
export const PROGRAM = "counter";

/** @internal */
export const BUILD = "build-a";

type Model = Supervision;

type Journal = Model["journal"];

/** @internal */
export type Msg = { readonly _tag: string; readonly [key: string]: unknown };

/** @internal */
export const pid = (n: number): string =>
  `process_0000000000e00800${Str.padStart(10, "0")(String(n))}`;

/** @internal A process no fold creates. */
export const FOREIGN = pid(9_999_999_999);

/** @internal */
export const policy = {
  maxDeliveries: 3,
  intensity: 5,
  periodMs: 5000,
  backoff: { minMs: 100, maxMs: 800, resetAfterMs: 5000 },
};

/** @internal */
export const ctx = (p: Policy = policy) => ({
  policy: p,
  process: A,
  name: NAME,
  build: BUILD,
  at: 0,
});

/** @internal */
// SAFETY: the walk builds each msg from a move the supervisor accepts in the folded model, so it is one of the supervisor's own messages.
export const step = (model: Model, msg: Msg): Model =>
  applyCell(supervisor, model, msg as never)[0];

/** @internal Accepted policies: every brake reachable (the waits of one window fit inside it). */
export const policies: fc.Arbitrary<Policy> = fc
  .record({
    intensity: fc.integer({ min: 1, max: 8 }),
    deliveries: fc.integer({ min: 1, max: 6 }),
    minMs: fc.integer({ min: 1, max: 200 }),
    spread: fc.integer({ min: 0, max: 800 }),
    slack: fc.integer({ min: 1, max: 5000 }),
    reset: fc.integer({ min: 1, max: 8000 }),
  })
  .map(({ intensity, deliveries, minMs, spread, slack, reset }) => {
    const maxMs = minMs + spread;
    let total = 0;

    for (let n = 0; n < intensity; n++) {
      total += Math.min(minMs * 2 ** n, maxMs);
    }

    return Schema.decodeUnknownSync(Policy)({
      maxDeliveries: Math.min(deliveries, intensity),
      intensity,
      periodMs: total + slack,
      backoff: { minMs, maxMs, resetAfterMs: reset },
    });
  });

// Unbiased picks: fast-check leans small numbers toward the first move otherwise.
const Cell = fc.record({
  move: fc.noBias(fc.nat()),
  pick: fc.noBias(fc.nat()),
  gap: fc.integer({ min: 0, max: 3000 }),
  error: fcErrorClass.filter((e) => e.length <= 40),
});

type Cell = typeof Cell extends fc.Arbitrary<infer A> ? A : never;

/** @internal */
export const tapes = fc.array(Cell, { minLength: 1, maxLength: 80 });

/** @internal Long tapes, so a walk reaches the rare journal states (the brake's) often. */
export const longTapes = fc.array(Cell, { minLength: 60, maxLength: 160 });

const LETTERS = ["l1", "l2", "l3"] as const;

const COMPLETIONS = new Set([
  "finished",
  "threw",
  "dead_written",
  "exit_written",
  "down_written",
  "started",
  "checkpointed",
]);

/** What the fold knows from its own moves only. */
type World = {
  model: Model;
  at: number;
  pids: number;
  /** The authority's process for the name, and whether it is live. */
  process: string;
  live: boolean;
  /** Successor start times, as the process ledger would report them. */
  restarts: Array<number>;
  crashes: number;
  healthyAt: number;
  /** Fresh failure classes per letter, and the limit each letter was judged by. */
  errors: Map<string, Array<string>>;
  /** Captured attempts: seq, and each observation the fold expects. */
  captured: Set<number>;
  observations: number;
  /** Every completion sent, for stale replays. */
  sent: Array<Msg>;
  requests: Map<string, string>;
  limit: number | null;
  reached: Set<string>;
};

type Move = {
  readonly name: string;
  readonly msg: Msg;
  readonly stale?: boolean;
  readonly apply?: () => void;
  /** How many tape values pick this move: crashes need several steps, so they weigh more. */
  readonly weight?: number;
};

/** Each move once per unit of its weight, so a tape value picks among them. */
const weighted = (options: ReadonlyArray<Move>): ReadonlyArray<Move> =>
  Arr.flatMap(options, (option) => Array.from({ length: option.weight ?? 1 }, () => option));

/** @internal */
export const reasonFor = (phase: "fresh" | "saved", error: string) =>
  ExitReason.cases.crashed.make({ phase: phase === "fresh" ? "step" : "saved_letter", error });

/** @internal */
export const receiptFor = (letter: string, process: string) => ({
  letter,
  input: { id: letter, m: { ...Tag.cases.poison.make({}), key: letter } },
  digest: `sha256:${letter}`,
  errors: [],
  tries: 0,
  result: null,
  process,
});

/** Which extra moves a walk offers: P15's `swapped`, and ticket 2927's `limited` outside idle with the
 *  admission exits (`refused`, `abandoned`) that reach writing_reply and clearing_attempt. */
type WalkOptions = { readonly swaps?: boolean; readonly limits?: boolean };

/** The moves possible from the current journal and the fold's world, with the extra moves asked for. */
const moves = (w: World, cell: Cell, options: WalkOptions): ReadonlyArray<Move> => {
  const all =
    options.limits === true
      ? [...journalMoves(w, cell), ...admissionExits(w, cell), ...busyLimits(w, cell)]
      : journalMoves(w, cell);

  if (options.swaps !== true) {
    return all;
  }

  // The runner begins a fresh step only for a letter not yet accepted; a compacted receipt was
  // (finding 2026-11-11-supervisor-walk-begins-compacted-letter), so this walk does not offer it.
  const base = Arr.filter(
    all,
    (m) =>
      m.name !== "begin_fresh" ||
      Arr.some(w.model.receipts, (r) => r.letter === m.msg.letter && r.input !== null),
  );

  // A swap names the process the journal holds, or one it does not, with a build the fold makes.
  const j = w.model.journal;

  const own = Match.value(j).pipe(
    Match.tag("idle", (j) => j.process),
    Match.tag("stepping", (j) => j.attempt.process),
    Match.tag("writing_exit", (j) => j.process),
    Match.orElse(() => w.process),
  );

  const build = `build-swap-${cell.pick % 4}`;

  return [
    ...base,
    { name: "swapped", weight: 3, msg: { ...Tag.cases.swapped.make({}), process: own, build } },
    { name: "swapped_foreign", msg: { ...Tag.cases.swapped.make({}), process: FOREIGN, build } },
  ];
};

/** A program limit that differs from the one the model holds, so it passes the reducer's equality check. */
const differing = (model: Model, cell: Cell): number | null => {
  const current = model.maxDeliveries ?? null;

  return current !== null && cell.pick % 4 === 0
    ? null
    : 1 + (((current ?? 0) + (cell.gap % 31)) % 32);
};

/** Ticket 2927: a refused letter (to writing_reply) and an abandoned attempt (to clearing_attempt), so a
 *  busy `limited` reaches those journals too. */
const admissionExits = (w: World, cell: Cell): ReadonlyArray<Move> => {
  const j = w.model.journal;

  if (j._tag !== "checking" && j._tag !== "stepping") {
    return [];
  }

  const abandoned = {
    name: "abandoned",
    msg: { ...Tag.cases.abandoned.make({}), seq: j.attempt.seq },
  };

  if (j._tag === "stepping") {
    return [abandoned];
  }

  const meta = from();

  return [
    abandoned,
    {
      name: "refused",
      msg: {
        ...Tag.cases.refused.make({}),
        seq: j.attempt.seq,
        reply: {
          name: w.model.name,
          id: j.attempt.letter,
          parent: "input_0000000000e008000000000001",
          by: meta.by,
          for: meta.for,
          digest: `sha256:${j.attempt.letter}`,
          answer: { _tag: "refused", reason: "changed_elsewhere", now: w.at + cell.gap },
        },
      },
    },
  ];
};

/** Ticket 2927: a `limited` sent while the journal holds open work. */
const busyLimits = (w: World, cell: Cell): ReadonlyArray<Move> =>
  w.model.journal._tag === "idle"
    ? []
    : [
        {
          name: "limited_busy",
          msg: { ...Tag.cases.limited.make({}), maxDeliveries: differing(w.model, cell) },
        },
      ];

const journalMoves = (w: World, cell: Cell): ReadonlyArray<Move> => {
  const j = w.model.journal;
  const meta = from();
  const old = Arr.filter(w.sent, (m) => COMPLETIONS.has(m._tag) && !sameWork(j, m));
  const stale =
    old.length === 0 ? [] : [{ name: "stale", msg: old[cell.pick % old.length]!, stale: true }];

  const later = {
    name: "advance",
    msg: { ...Tag.cases.healthy.make({}), at: w.at + cell.gap },
    apply: () => (w.at += cell.gap),
  };

  switch (j._tag) {
    case "idle": {
      const letter = LETTERS[cell.pick % LETTERS.length]!;
      const receipt = Option.getOrUndefined(
        Arr.findFirst(w.model.receipts, (r) => r.letter === letter),
      );

      const fresh: Array<Move> =
        receipt === undefined
          ? [
              {
                name: "received",
                weight: 4,
                msg: { ...Tag.cases.received.make({}), receipt: receiptFor(letter, j.process) },
              },
            ]
          : [];

      const request = `restart-${cell.pick % 3}`;

      const compactable = Option.getOrUndefined(
        Arr.findFirst(w.model.receipts, (r) => r.tries === 0 && r.input !== null),
      );

      return [
        ...fresh,
        ...(receipt !== undefined && receipt.result === null
          ? [
              {
                name: "begin_fresh",
                weight: 6,
                msg: {
                  ...Tag.cases.begin.make({}),
                  process: j.process,
                  letter,
                  build: w.model.build,
                  phase: "fresh",
                  at: w.at,
                },
              },
            ]
          : []),
        {
          name: "begin_saved",
          weight: 2,
          msg: {
            ...Tag.cases.begin.make({}),
            process: j.process,
            letter: `saved-${letter}`,
            build: w.model.build,
            phase: "saved",
            at: w.at,
          },
        },
        later,
        { name: "healthy", msg: { ...Tag.cases.healthy.make({}), at: w.at } },
        {
          name: "interrupted_activity",
          msg: {
            ...Tag.cases.interrupted.make({}),
            process: j.process,
            letter: `marker-${letter}`,
            build: w.model.build,
            reason: ExitReason.cases.crashed.make({ phase: "interrupted" }),
            from: meta,
            at: w.at,
          },
        },
        {
          name: "restart",
          msg: {
            ...Tag.cases.restart_requested.make({}),
            id: request,
            build: w.requests.get(request) ?? `build-${cell.pick % 2}`,
            live: w.live,
            process: w.process,
            program: PROGRAM,
            from: meta,
          },
        },
        ...(compactable === undefined
          ? []
          : [
              {
                name: "compacted",
                msg: {
                  ...Tag.cases.compacted.make({}),
                  letter: compactable.letter,
                  digest: `sha256:${compactable.letter}`,
                },
              },
            ]),
        {
          name: "limited",
          msg: {
            ...Tag.cases.limited.make({}),
            maxDeliveries: cell.gap % 3 === 0 ? null : 1 + (cell.gap % 4),
          },
        },
        ...stale,
      ];
    }

    case "stepping": {
      const seq = j.attempt.seq;

      return [
        { name: "finished", msg: { ...Tag.cases.finished.make({}), seq } },
        {
          name: "threw",
          weight: 4,
          msg: {
            ...Tag.cases.threw.make({}),
            seq,
            error: cell.error,
            reason: reasonFor(j.attempt.phase, cell.error),
            from: meta,
          },
        },
        {
          name: "interrupted_attempt",
          msg: {
            ...Tag.cases.interrupted.make({}),
            process: j.attempt.process,
            letter: `marker-${cell.pick}`,
            build: j.attempt.build,
            reason: ExitReason.cases.crashed.make({ phase: "interrupted" }),
            from: meta,
            at: w.at + cell.gap,
          },
        },
        ...stale,
      ];
    }

    case "swapping":
      return [
        {
          name: "swap_completed",
          msg: { ...Tag.cases.swap_completed.make({}), load: j.change.load },
        },
        ...stale,
      ];
    case "checking":
      return [
        {
          name: "admitted",
          msg: {
            ...Tag.cases.admitted.make({}),
            seq: j.attempt.seq,
            receipt: receiptFor(j.attempt.letter, j.attempt.process),
          },
        },
        {
          name: "check_threw",
          weight: 4,
          msg: {
            ...Tag.cases.check_threw.make({}),
            seq: j.attempt.seq,
            receipt: receiptFor(j.attempt.letter, j.attempt.process),
            error: cell.error,
            reason: reasonFor("fresh", cell.error),
            from: meta,
          },
        },
        ...stale,
      ];
    case "writing_reply":
      return [
        { name: "reply_written", msg: { ...Tag.cases.reply_written.make({}), seq: j.attempt.seq } },
        ...stale,
      ];
    case "clearing_attempt":
      return [
        {
          name: "attempt_cleared",
          msg: { ...Tag.cases.attempt_cleared.make({}), seq: j.attempt.seq },
        },
        ...stale,
      ];
    case "writing_dead":
      return [
        { name: "dead_written", msg: { ...Tag.cases.dead_written.make({}), seq: j.failure.seq } },
        ...stale,
      ];
    case "writing_exit": {
      // The exit lands 0 to 50 ms after the throw, so a wait counted from the throw shows.
      const late = cell.gap % 51;

      return [
        {
          name: "exit_written",
          msg: {
            ...Tag.cases.exit_written.make({}),
            process: j.process,
            restarts: [...w.restarts],
            at: w.at + late,
            program: PROGRAM,
          },
          apply: () => {
            w.live = false;
            w.at += late;
          },
        },
        ...stale,
      ];
    }

    case "writing_down":
      return [
        {
          name: "down_written",
          msg: { ...Tag.cases.down_written.make({}), process: j.recovery.process },
        },
        ...stale,
      ];
    case "waiting_recovery":
      return [
        later,
        { name: "due", msg: { ...Tag.cases.due.make({}), at: w.at, program: PROGRAM, from: meta } },
        {
          name: "adopted",
          msg: {
            ...Tag.cases.adopted.make({}),
            process: pid(w.pids + 1),
            build: BUILD,
            restarts: [...w.restarts, w.at],
          },
        },
        ...stale,
      ];
    case "waiting_start": {
      const until = j.timing._tag === "scheduled" ? j.timing.until : w.at;
      const ready = w.at >= until;

      return [
        later,
        ready
          ? {
              name: "started",
              msg: {
                ...Tag.cases.started.make({}),
                id: j.request.id,
                process: pid(w.pids + 1),
                at: w.at,
              },
            }
          : {
              name: "started_early",
              msg: {
                ...Tag.cases.started.make({}),
                id: j.request.id,
                process: pid(w.pids + 1),
                at: w.at,
              },
            },
        ...(j.timing._tag === "scheduled"
          ? [
              {
                name: "adopted",
                msg: {
                  ...Tag.cases.adopted.make({}),
                  process: pid(w.pids + 1),
                  build: BUILD,
                  restarts: [...w.restarts, w.at],
                },
              },
            ]
          : []),
        ...stale,
      ];
    }

    case "checkpointing":
      return [
        {
          name: "checkpointed",
          msg: {
            ...Tag.cases.checkpointed.make({}),
            after: j.after,
            process: j.process,
            restarts: [...w.restarts],
            at: w.at,
          },
        },
        ...stale,
      ];
  }
};

type Observer = (before: Model, move: Move, after: Model, w: World) => void;

/** @internal Folds one tape through the real machine, calling each observer after every step. */
export const walk = (
  p: Policy,
  tape: ReadonlyArray<Cell>,
  observe: Observer,
  options: WalkOptions = {},
): World => {
  const w: World = {
    model: supervisor.init(null, ctx(p))[0],
    at: 0,
    pids: 0,
    process: A,
    live: true,
    restarts: [],
    crashes: 0,
    healthyAt: 0,
    errors: new Map(),
    captured: new Set(),
    observations: 0,
    sent: [],
    requests: new Map(),
    limit: null,
    reached: new Set(),
  };

  for (const cell of tape) {
    const offered = weighted(moves(w, cell, options));
    const move = offered[cell.move % offered.length]!;
    const before = w.model;
    move.apply?.();
    const after = step(before, move.msg);
    w.reached.add(after.journal._tag);
    w.reached.add(move.name);
    account(before, move, after, w, p);
    w.model = after;
    observe(before, move, after, w);

    if (move.stale !== true && move.name !== "advance") {
      w.sent.push(move.msg);
    }
  }

  return w;
};

/** Keeps the fold's own account. It reads only its own moves and which way the journal went. */
const account = (before: Model, move: Move, after: Model, w: World, p: Policy): void => {
  if (move.stale === true) {
    return;
  }

  const msg = move.msg;

  switch (move.name) {
    case "limited":
      w.limit = msg.maxDeliveries === null ? null : Number(msg.maxDeliveries);

      return;
    case "threw":
    case "check_threw":
    case "interrupted_attempt":
    case "interrupted_activity": {
      if (before.journal._tag === "stepping" || before.journal._tag === "checking") {
        const attempt = before.journal.attempt;

        if (w.captured.has(attempt.seq)) {
          return;
        }

        w.captured.add(attempt.seq);

        if ((move.name === "threw" || move.name === "check_threw") && attempt.phase === "fresh") {
          w.errors.set(attempt.letter, [
            ...(w.errors.get(attempt.letter) ?? []),
            String(msg.error),
          ]);
        }
      }

      if (move.name === "interrupted_activity" && after.journal._tag === "idle") {
        return;
      }

      w.observations++;
      w.crashes++;

      return;
    }

    case "restart": {
      if (!w.requests.has(String(msg.id)) && after !== before) {
        w.requests.set(String(msg.id), String(msg.build));
      }

      return;
    }

    case "started":
    case "adopted": {
      w.pids++;
      w.process = pid(w.pids);
      w.live = true;
      w.restarts.push(w.at);

      return;
    }

    case "checkpointed":
      w.healthyAt = w.at;

      return;
    case "advance":
    case "healthy":
      if (before.journal._tag === "idle" && w.at - w.healthyAt >= p.backoff.resetAfterMs) {
        w.crashes = 0;
        w.healthyAt = w.at;
      }

      return;
  }
};

/** Whether a completion names the work the journal holds now. */
const sameWork = (j: Journal, msg: Msg): boolean => {
  switch (msg._tag) {
    case "finished":
      return j._tag === "stepping" && j.attempt.seq === msg.seq;
    case "dead_written":
      return j._tag === "writing_dead" && j.failure.seq === msg.seq;
    case "exit_written":
      return j._tag === "writing_exit" && j.process === msg.process;
    case "down_written":
      return j._tag === "writing_down" && j.recovery.process === msg.process;
    case "started":
      return j._tag === "waiting_start" && j.request.id === msg.id;
    case "checkpointed":
      return j._tag === "checkpointing" && j.after === msg.after && j.process === msg.process;
    default:
      return false;
  }
};
