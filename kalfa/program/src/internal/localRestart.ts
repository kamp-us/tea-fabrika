import type { Effect } from "effect";

import type { LocalDecision, Started, Starting } from "./facts.ts";
import type { Defect, Pid } from "./schemas.ts";

export type Retry = Extract<LocalDecision, { _tag: "restart" }>;

/** The one life that a saved decision still owes, and the death before it. */
export interface Next {
  readonly pid: Pid;
  readonly last: Pid;
  readonly reason: Defect;
}

/** A live successor keeps its count after the pending wait has been consumed. */
export interface Remaining {
  readonly used: number;
  readonly unknown: boolean;
  readonly pending?: { readonly decision: Retry; readonly last: Pid; readonly reason: Defect };
}

/** What the exclusive registry needs from the host for a recoverable restart. */
export interface LocalRestarts {
  readonly publish: (start: Starting, fact: Started) => Effect.Effect<number, unknown>;
  readonly save: (
    start: Starting,
    pid: Pid,
    reason: Defect,
    local: LocalDecision,
  ) => Effect.Effect<void, unknown>;
  readonly resume: (start: Starting, pending: Retry) => Effect.Effect<void, unknown>;
}
