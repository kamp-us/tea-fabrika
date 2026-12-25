/**
 * The build inbox, as one rival machine. The rules are in `../../SPEC.md`.
 *
 * How to change it:
 * - `builds` has one record for each build name, with the outcome of its newest attempt. Add a field to `Build` and to
 *   `fresh`. `earlier` has the outcomes of the attempts before that, for the builds asked again.
 * - Each input is one entry of `inputs`. Its `run` is a pure function: it checks the failures in the order of the
 *   spec, then gives the keys of the model that change, the answer and the announcements.
 * - A step that is `ok` and changes nothing gives only an answer: no model, no events.
 * - Each question is one entry of `outputs`.
 */
import { Effect, Schema } from "effect";

import * as Machine from "../../../../rival/Machine.ts";

// ---- What is kept ----
const Outcome = Schema.Literals(["passed", "failed"]);
const State = Schema.Literals(["waiting", "ready", "taken", "closed"]);
const Build = Schema.Struct({
  build: Schema.String,
  /** The person who asked. */
  who: Schema.String,
  state: State,
  /** `null` until a result is in. */
  outcome: Schema.NullOr(Outcome),
  /** The person who took it, or `null`. */
  by: Schema.NullOr(Schema.String),
  /** The last snooze, or `null`. A close clears it. */
  until: Schema.NullOr(Schema.Int),
});
type Build = typeof Build.Type;
type Outcome = typeof Outcome.Type;
const M = Machine.model({
  builds: Schema.Record(Schema.String, Build),
  /**
   * The outcomes of attempts 1, 2 and so on, without the newest. A build never asked again has no entry. The default is
   * for a record saved before there was an `again`.
   */
  earlier: Schema.Record(Schema.String, Schema.Array(Outcome)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed({})),
  ),
});
type Model = {
  readonly builds: Readonly<Record<string, Build>>;
  readonly earlier: Readonly<Record<string, ReadonlyArray<Outcome>>>;
};
/** One run of a build, counted from 1. `outcome` is `null` until its result is in. */
const Attempt = Schema.Struct({ attempt: Schema.Number, outcome: Schema.NullOr(Outcome) });

// ---- The declared failures ----
export class Known extends Schema.TaggedError<Known>()("Known", { state: State }) {}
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

// ---- Small helpers ----
/** Own keys only, so that a build named `toString` is not found by mistake. */
const find = (model: Model, build: string): Build | undefined =>
  Object.hasOwn(model.builds, build) ? model.builds[build] : undefined;
const earlierOf = (model: Model, build: string): ReadonlyArray<Outcome> =>
  Object.hasOwn(model.earlier, build) ? model.earlier[build]! : [];
/** The model with one build replaced. */
const put = (model: Model, next: Build) => ({ builds: { ...model.builds, [next.build]: next } });
/** True when someone other than `who` holds the build. It may be `waiting` again. Check for `closed` first. */
const heldByOther = (found: Build, who: string): found is Build & { by: string } =>
  found.by !== null && found.by !== who;
const snoozedAt = (found: Build, now: number) => found.until !== null && found.until > now;
/** The builds that pass `keep`, as the lists of the spec, by build name. */
const list = (model: Model, keep: (found: Build) => boolean) =>
  Object.values(model.builds)
    .filter(keep)
    .map(({ build, outcome }) => ({ build, outcome }))
    .toSorted((a, b) => (a.build < b.build ? -1 : a.build > b.build ? 1 : 0));

const Listed = Schema.Array(
  Schema.Struct({ build: Schema.String, outcome: Schema.NullOr(Outcome) }),
);

export const inbox = Machine.make("inbox", {
  model: M.fields,
  init: () => ({ builds: {}, earlier: {} }),
  inputs: {
    ask: M.input({
      payload: { build: Schema.String, who: Schema.String },
      success: Schema.Struct({ build: Schema.String }),
      error: Known,
      run: (model, { build, who }) => {
        const found = find(model, build);
        if (found !== undefined) return Machine.fail(new Known({ state: found.state }));
        const fresh: Build = { build, who, state: "waiting", outcome: null, by: null, until: null };
        return { model: put(model, fresh), answer: { build }, events: [["asked", { build, who }]] };
      },
    }),
    result: M.input({
      // No `attempt` means attempt 1: the old runner does not send it.
      payload: {
        build: Schema.String,
        outcome: Outcome,
        attempt: Schema.optionalKey(Schema.Number),
      },
      success: Schema.Struct({ build: Schema.String, outcome: Outcome }),
      error: Schema.Union([Unknown, Closed, Stale, Settled]),
      run: (model, { attempt = 1, build, outcome }) => {
        const found = find(model, build);
        if (found === undefined) return Machine.fail(new Unknown({ build }));
        if (found.state === "closed") return Machine.fail(new Closed());
        const before = earlierOf(model, build);
        const newest = before.length + 1;
        if (attempt !== newest) {
          // The runner may answer an old attempt twice too.
          if (before[attempt - 1] === outcome) return { answer: { build, outcome } };
          return Machine.fail(new Stale({ attempt: newest }));
        }
        // The runner may answer twice: the same outcome again is `ok` and changes nothing.
        if (found.outcome === outcome) return { answer: { build, outcome } };
        // `Settled` carries the outcome the build has already.
        if (found.outcome !== null) return Machine.fail(new Settled({ outcome: found.outcome }));
        return {
          // Someone may hold it already, from before it was asked again.
          model: put(model, { ...found, state: found.by === null ? "ready" : "taken", outcome }),
          answer: { build, outcome },
          events: [
            newest === 1
              ? ["finished", { build, outcome }]
              : ["finished-again", { build, outcome, attempt: newest }],
          ],
        };
      },
    }),
    again: M.input({
      payload: { build: Schema.String, who: Schema.String },
      success: Schema.Struct({ build: Schema.String, attempt: Schema.Number }),
      error: Schema.Union([Unknown, Closed, Waiting, Passed]),
      run: (model, { build, who }) => {
        const found = find(model, build);
        if (found === undefined) return Machine.fail(new Unknown({ build }));
        if (found.state === "closed") return Machine.fail(new Closed());
        if (found.outcome === null) return Machine.fail(new Waiting());
        if (found.outcome === "passed") return Machine.fail(new Passed());
        const outcomes = [...earlierOf(model, build), found.outcome];
        const attempt = outcomes.length + 1;
        return {
          model: {
            // It keeps `by`, so the person who took it has it again when the result comes.
            ...put(model, { ...found, state: "waiting", outcome: null, until: null }),
            earlier: { ...model.earlier, [build]: outcomes },
          },
          answer: { build, attempt },
          events: [["asked-again", { build, who, attempt }]],
        };
      },
    }),
    take: M.input({
      payload: { build: Schema.String, who: Schema.String },
      success: Schema.Struct({ build: Schema.String, who: Schema.String }),
      error: Schema.Union([Unknown, Closed, Waiting, Taken]),
      run: (model, { build, who }) => {
        const found = find(model, build);
        if (found === undefined) return Machine.fail(new Unknown({ build }));
        if (found.state === "closed") return Machine.fail(new Closed());
        if (found.state === "waiting") return Machine.fail(new Waiting());
        if (heldByOther(found, who)) return Machine.fail(new Taken({ by: found.by }));
        if (found.state === "taken") return { answer: { build, who } };
        return {
          model: put(model, { ...found, state: "taken", by: who }),
          answer: { build, who },
          events: [["taken", { build, who }]],
        };
      },
    }),
    snooze: M.input({
      // `until` is a plain number here so that a bad time reaches the handler and gets `BadTime`, after the other checks.
      payload: { build: Schema.String, who: Schema.String, until: Schema.Number },
      success: Schema.Struct({ build: Schema.String, until: Schema.Int }),
      error: Schema.Union([Unknown, Closed, Waiting, NotYours, BadTime]),
      run: (model, { build, who, until }) => {
        const found = find(model, build);
        if (found === undefined) return Machine.fail(new Unknown({ build }));
        if (found.state === "closed") return Machine.fail(new Closed());
        if (found.state === "waiting") return Machine.fail(new Waiting());
        if (heldByOther(found, who)) return Machine.fail(new NotYours({ by: found.by }));
        if (!Number.isInteger(until) || until < 0) return Machine.fail(new BadTime({ until }));
        if (found.until === until) return { answer: { build, until } };
        return {
          model: put(model, { ...found, until }),
          answer: { build, until },
          events: [["snoozed", { build, until }]],
        };
      },
    }),
    close: M.input({
      payload: { build: Schema.String, who: Schema.String },
      success: Schema.Struct({ build: Schema.String }),
      error: Schema.Union([Unknown, NotYours]),
      run: (model, { build, who }) => {
        const found = find(model, build);
        if (found === undefined) return Machine.fail(new Unknown({ build }));
        // Closing a closed build is `ok` for anyone and changes nothing.
        if (found.state === "closed") return { answer: { build } };
        if (heldByOther(found, who)) return Machine.fail(new NotYours({ by: found.by }));
        return {
          // `who`, `outcome` and `by` stay as they were. The snooze is cleared.
          model: put(model, { ...found, state: "closed", until: null }),
          answer: { build },
          events: [["closed", { build, by: who }]],
        };
      },
    }),
  },
  outputs: {
    build: M.output(
      Schema.NullOr(Build),
      (model, { build }: { readonly build: string }) => find(model, build) ?? null,
    ),
    inbox: M.output(Listed, (model, { now }: { readonly now: number }) =>
      list(model, (found) => found.state === "ready" && !snoozedAt(found, now)),
    ),
    mine: M.output(Listed, (model, { who, now }: { readonly who: string; readonly now: number }) =>
      list(model, (found) => found.state === "taken" && found.by === who && !snoozedAt(found, now)),
    ),
    attempts: M.output(
      Schema.NullOr(Schema.Array(Attempt)),
      (model, { build }: { readonly build: string }) => {
        const found = find(model, build);
        if (found === undefined) return null;
        return [...earlierOf(model, build), found.outcome].map((outcome, i) => ({
          attempt: i + 1,
          outcome,
        }));
      },
    ),
    waiting: M.output(Schema.Array(Schema.String), (model) =>
      Object.values(model.builds)
        .filter((found) => found.state === "waiting")
        .map(({ build }) => build)
        .toSorted(),
    ),
  },
  events: {
    asked: Schema.Struct({ build: Schema.String, who: Schema.String }),
    /** The result of attempt 1. A later attempt gives `finished-again`. */
    finished: Schema.Struct({ build: Schema.String, outcome: Outcome }),
    "asked-again": Schema.Struct({
      build: Schema.String,
      who: Schema.String,
      attempt: Schema.Number,
    }),
    "finished-again": Schema.Struct({
      build: Schema.String,
      outcome: Outcome,
      attempt: Schema.Number,
    }),
    taken: Schema.Struct({ build: Schema.String, who: Schema.String }),
    snoozed: Schema.Struct({ build: Schema.String, until: Schema.Int }),
    closed: Schema.Struct({ build: Schema.String, by: Schema.String }),
  },
});

/** What each question needs in its argument. `open.ts` checks this before it reads. */
export const questions: Record<string, Schema.Top> = {
  build: Schema.Struct({ build: Schema.String }),
  inbox: Schema.Struct({ now: Schema.Number }),
  mine: Schema.Struct({ who: Schema.String, now: Schema.Number }),
  attempts: Schema.Struct({ build: Schema.String }),
  waiting: Schema.Unknown,
};
