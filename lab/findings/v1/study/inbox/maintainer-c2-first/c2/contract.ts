/**
 * The build inbox: what it takes in, what it answers, what it announces. No code here.
 * The rules are in `../../SPEC.md`. The code is in `program.ts`.
 *
 * To add an input: add an `Rpc.make` line to `inputs` here, then a handler of the same name in `program.ts`.
 * To add a question: the same, in `reads`. To add an announcement: add it to `events`.
 */
import { Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Program } from "../../../../candidate2/kalfa.ts";

export const Outcome = Schema.Literals(["passed", "failed"]);
export const BuildState = Schema.Literals(["waiting", "ready", "taken", "closed"]);

/** One build, as the program keeps it and as the `build` question answers it. */
export const Build = Schema.Struct({
  build: Schema.String,
  /** The person who asked. */
  who: Schema.String,
  state: BuildState,
  /** `null` until a result is in. */
  outcome: Schema.NullOr(Outcome),
  /** The person who took it, or `null`. A close keeps it. */
  by: Schema.NullOr(Schema.String),
  /** The last snooze, or `null`. A close clears it. */
  until: Schema.NullOr(Schema.Number),
});
export type Build = typeof Build.Type;

/** One run of a build, counted from 1. `outcome` is `null` until its result is in. */
const Attempt = Schema.Struct({ attempt: Schema.Number, outcome: Schema.NullOr(Outcome) });

/** One line of the `inbox` and `mine` lists. */
const Line = Schema.Struct({ build: Schema.String, outcome: Outcome });

// ---- The failures. The class name is the `tag` a caller sees, the fields are its `data`. ----
export class Known extends Schema.TaggedError<Known>()("Known", { state: BuildState }) {}
export class Unknown extends Schema.TaggedError<Unknown>()("Unknown", { build: Schema.String }) {}
export class Closed extends Schema.TaggedError<Closed>()("Closed", {}) {}
export class Settled extends Schema.TaggedError<Settled>()("Settled", { outcome: Outcome }) {}
export class Waiting extends Schema.TaggedError<Waiting>()("Waiting", {}) {}
/** `attempt` is the number of the newest attempt. */
export class Stale extends Schema.TaggedError<Stale>()("Stale", { attempt: Schema.Number }) {}
export class Passed extends Schema.TaggedError<Passed>()("Passed", {}) {}
export class Taken extends Schema.TaggedError<Taken>()("Taken", { by: Schema.String }) {}
export class NotYours extends Schema.TaggedError<NotYours>()("NotYours", { by: Schema.String }) {}
export class BadTime extends Schema.TaggedError<BadTime>()("BadTime", { until: Schema.Number }) {}

const build = Schema.String;
const who = Schema.String;

export const Inbox = Program.make("inbox", {
  inputs: RpcGroup.make(
    Rpc.make("ask", {
      payload: { build, who },
      success: Schema.Struct({ build }),
      error: Known,
    }),
    Rpc.make("result", {
      // No `attempt` means attempt 1: the old runner does not send it.
      payload: { build, outcome: Outcome, attempt: Schema.optionalKey(Schema.Number) },
      success: Schema.Struct({ build, outcome: Outcome }),
      error: Schema.Union([Unknown, Closed, Stale, Settled]),
    }),
    Rpc.make("again", {
      payload: { build, who },
      success: Schema.Struct({ build, attempt: Schema.Number }),
      error: Schema.Union([Unknown, Closed, Waiting, Passed]),
    }),
    Rpc.make("take", {
      payload: { build, who },
      success: Schema.Struct({ build, who }),
      error: Schema.Union([Unknown, Closed, Waiting, Taken]),
    }),
    Rpc.make("snooze", {
      // `until` is any number here, so that a bad one gets `BadTime` and not a refusal of the whole message.
      payload: { build, who, until: Schema.Number },
      success: Schema.Struct({ build, until: Schema.Number }),
      error: Schema.Union([Unknown, Closed, Waiting, NotYours, BadTime]),
    }),
    Rpc.make("close", {
      payload: { build, who },
      success: Schema.Struct({ build }),
      error: Schema.Union([Unknown, NotYours]),
    }),
  ),
  reads: RpcGroup.make(
    Rpc.make("build", { payload: { build }, success: Schema.NullOr(Build) }),
    Rpc.make("inbox", { payload: { now: Schema.Number }, success: Schema.Array(Line) }),
    Rpc.make("mine", { payload: { who, now: Schema.Number }, success: Schema.Array(Line) }),
    Rpc.make("attempts", { payload: { build }, success: Schema.NullOr(Schema.Array(Attempt)) }),
    Rpc.make("waiting", { success: Schema.Array(Schema.String) }),
  ),
  events: {
    asked: Schema.Struct({ build, who }),
    /** The result of attempt 1. A later attempt gives `finished-again`. */
    finished: Schema.Struct({ build, outcome: Outcome }),
    "asked-again": Schema.Struct({ build, who, attempt: Schema.Number }),
    "finished-again": Schema.Struct({ build, outcome: Outcome, attempt: Schema.Number }),
    taken: Schema.Struct({ build, who }),
    snoozed: Schema.Struct({ build, until: Schema.Number }),
    /** `by` is the person who closed it. */
    closed: Schema.Struct({ build, by: Schema.String }),
  },
});
