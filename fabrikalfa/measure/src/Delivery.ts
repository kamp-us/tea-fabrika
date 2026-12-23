/**
 * The one place that calculates how work moves. Pure: no clock, no network, no file. The words are in `GLOSSARY.md`.
 *
 * `DeliveryAnswer` is what the command prints and what the page draws. In it `null` always means unknown, and
 * `unknown` counts each gap and names the pull requests behind it.
 */
import { Schema } from "effect";

import { Ending, type Snapshot, Time } from "./Snapshot.ts";
import type { Window } from "./Window.ts";

/** Minutes to four places: a second is 0.0167, so no second is lost. */
const Minutes = Schema.Finite;
const Numbers = Schema.Array(Schema.Int);

/** The nearest-rank middle and 90th percentile. Under 10 values there is no 90th, and `values` holds them all. */
export const Spread = Schema.Struct({
  n: Schema.Int,
  middle: Schema.NullOr(Minutes),
  slowestTenth: Schema.NullOr(Minutes),
  longest: Schema.NullOr(Minutes),
  values: Schema.NullOr(Schema.Array(Minutes)),
  unit: Schema.Literal("minutes"),
});
export type Spread = typeof Spread.Type;

/** Where a pull request is between two events. */
export const PARTS = [
  "before-the-first-answer",
  "after-changes",
  "reviewed-checks-running",
  "reviewed-nothing-running",
  "in-the-queue",
  "out-of-the-queue",
] as const;
export const Part = Schema.Literals(PARTS);
export type Part = typeof Part.Type;

export const WAITS = [
  "queue",
  "conflict",
  "changes",
  "checks",
  "review",
  "nobody",
  "unknown",
] as const;
export const WaitsFor = Schema.Literals(WAITS);
export type WaitsFor = typeof WaitsFor.Type;

const link = { number: Schema.Int, title: Schema.String, url: Schema.String };

export const DeliveryAnswer = Schema.Struct({
  version: Schema.Literal(1),
  repository: Schema.String,
  window: Schema.Struct({
    from: Time,
    to: Time,
    /** False when the file reaches over only a part of the window. Then `holds` is that part, or null for none. */
    covered: Schema.Boolean,
    holds: Schema.NullOr(Schema.Struct({ from: Time, to: Time })),
  }),
  read: Schema.Struct({
    at: Time,
    lastTry: Schema.Struct({ at: Time, failed: Schema.NullOr(Schema.String) }),
  }),
  /** Open pull requests as they stood at `read.at`, whatever the window. */
  open: Schema.Struct({
    count: Schema.Int,
    waits: Schema.Array(Schema.Struct({ for: WaitsFor, count: Schema.Int, pullRequests: Numbers })),
    pullRequests: Schema.Array(
      Schema.Struct({
        ...link,
        openedAt: Time,
        age: Minutes,
        draft: Schema.Boolean,
        waitsFor: WaitsFor,
        since: Schema.NullOr(Time),
        why: Schema.String,
        /** The review answer the row rests on. */
        answer: Schema.NullOr(Schema.String),
      }),
    ),
  }),
  merged: Schema.Struct({
    openedToMerged: Spread,
    pullRequests: Schema.Array(
      Schema.Struct({
        ...link,
        openedAt: Time,
        mergedAt: Time,
        minutes: Minutes,
        parts: Schema.NullOr(Schema.Record(Part, Minutes)),
        answers: Schema.NullOr(
          Schema.Array(
            Schema.Struct({
              at: Time,
              says: Schema.Literals(["merge-ready", "changes"]),
              url: Schema.String,
            }),
          ),
        ),
        tries: Schema.NullOr(
          Schema.Array(Schema.Struct({ from: Time, to: Time, ended: Ending, minutes: Minutes })),
        ),
        machineWait: Schema.NullOr(Minutes),
        build: Schema.NullOr(Schema.String),
      }),
    ),
  }),
  /** `share` is of all the open time of the merged pull requests whose parts are known. `n` had any time in it. */
  parts: Schema.Array(
    Schema.Struct({
      part: Part,
      minutes: Minutes,
      share: Schema.NullOr(Schema.Finite),
      n: Schema.Int,
    }),
  ),
  queue: Schema.Struct({
    tries: Schema.Int,
    left: Schema.Array(Schema.Struct({ reason: Ending, count: Schema.Int, pullRequests: Numbers })),
    queueTime: Spread,
    machineWait: Spread,
  }),
  /** Tickets a merge closed. `links` counts every ticket a merged pull request links to, also those that do not fit. */
  tickets: Schema.Struct({
    links: Schema.Int,
    filedToMerged: Spread,
    closed: Schema.Array(Schema.Struct({ ...link, by: Schema.Int, minutes: Minutes })),
  }),
  unknown: Schema.Array(
    Schema.Struct({ what: Schema.String, count: Schema.Int, pullRequests: Numbers }),
  ),
});
export type DeliveryAnswer = typeof DeliveryAnswer.Type;

/** The names of the gaps, in the order `unknown` lists them. */
export const GAPS = {
  noTicket: "merged pull requests that close no ticket",
  parts: "merged pull requests whose parts and tries are not known",
  machineWait: "merged pull requests whose machine wait is not known",
  tickets: "merged pull requests whose ticket links are not known",
  waitsFor: "open pull requests where it is not known what they wait for",
  since: "open pull requests where it is not known since when they wait",
} as const;

/** Answers from the snapshot alone, for one window. */
export const answer = (_snapshot: Snapshot, _window: Window): DeliveryAnswer => {
  throw new Error("not built");
};
