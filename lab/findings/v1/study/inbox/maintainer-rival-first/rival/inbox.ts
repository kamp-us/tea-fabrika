/**
 * The build inbox, as one rival machine. The rules are in `../../SPEC.md` and `../../withheld/CHANGE.md`.
 *
 * How to change it:
 * - The whole state is `builds`: one record for each build name. Add a field to `Build` and to `fresh`.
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
/** What the question `build` gives. */
const Shown = Schema.Struct({
  build: Schema.String,
  /** The person who asked. */
  who: Schema.String,
  state: State,
  /** The newest attempt's outcome. `null` until its result is in. */
  outcome: Schema.NullOr(Outcome),
  /** The person who took it, or `null`. */
  by: Schema.NullOr(Schema.String),
  /** The last snooze, or `null`. A close clears it. */
  until: Schema.NullOr(Schema.Int),
});
/** What is kept. */
const Build = Schema.Struct({
  ...Shown.fields,
  /**
   * The outcomes of the attempts before the newest, oldest first. A build saved before there were attempts has no such
   * key, and is read as one with none.
   */
  earlier: Schema.Array(Outcome).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
});
type Build = typeof Build.Type;
const M = Machine.model({ builds: Schema.Record(Schema.String, Build) });
type Model = { readonly builds: Readonly<Record<string, Build>> };

// ---- The declared failures ----
export class Known extends Schema.TaggedError<Known>()("Known", { state: State }) {}
export class Unknown extends Schema.TaggedError<Unknown>()("Unknown", { build: Schema.String }) {}
export class Closed extends Schema.TaggedError<Closed>()("Closed", {}) {}
export class Stale extends Schema.TaggedError<Stale>()("Stale", { attempt: Schema.Int }) {}
export class Settled extends Schema.TaggedError<Settled>()("Settled", { outcome: Outcome }) {}
export class Waiting extends Schema.TaggedError<Waiting>()("Waiting", {}) {}
export class Passed extends Schema.TaggedError<Passed>()("Passed", {}) {}
export class Taken extends Schema.TaggedError<Taken>()("Taken", { by: Schema.String }) {}
export class NotYours extends Schema.TaggedError<NotYours>()("NotYours", { by: Schema.String }) {}
export class BadTime extends Schema.TaggedError<BadTime>()("BadTime", { until: Schema.Number }) {}

// ---- Small helpers ----
/** Own keys only, so that a build named `toString` is not found by mistake. */
const find = (model: Model, build: string): Build | undefined =>
  Object.hasOwn(model.builds, build) ? model.builds[build] : undefined;
/** The model with one build replaced. */
const put = (model: Model, next: Build) => ({ builds: { ...model.builds, [next.build]: next } });
/** The number of the newest attempt, counted from 1. */
const newest = (found: Build) => found.earlier.length + 1;
/** True when someone other than `who` holds the build. */
const heldByOther = (found: Build, who: string): found is Build & { by: string } =>
  found.state === "taken" && found.by !== null && found.by !== who;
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
  init: () => ({ builds: {} }),
  inputs: {
    ask: M.input({
      payload: { build: Schema.String, who: Schema.String },
      success: Schema.Struct({ build: Schema.String }),
      error: Known,
      run: (model, { build, who }) => {
        const found = find(model, build);
        if (found !== undefined) return Machine.fail(new Known({ state: found.state }));
        const fresh: Build = {
          build,
          who,
          state: "waiting",
          outcome: null,
          by: null,
          until: null,
          earlier: [],
        };
        return { model: put(model, fresh), answer: { build }, events: [["asked", { build, who }]] };
      },
    }),
    result: M.input({
      // `attempt` is a plain number so that an odd one reaches the handler and gets `Stale`.
      payload: {
        build: Schema.String,
        outcome: Outcome,
        attempt: Schema.optionalKey(Schema.Number),
      },
      success: Schema.Struct({ build: Schema.String, outcome: Outcome }),
      error: Schema.Union([Unknown, Closed, Stale, Settled]),
      run: (model, { build, outcome, attempt = 1 }) => {
        const found = find(model, build);
        if (found === undefined) return Machine.fail(new Unknown({ build }));
        if (found.state === "closed") return Machine.fail(new Closed());
        const last = newest(found);
        if (attempt !== last)
          // An old attempt may repeat its own outcome. Anything else is too late.
          return found.earlier[attempt - 1] === outcome
            ? { answer: { build, outcome } }
            : Machine.fail(new Stale({ attempt: last }));
        // The runner may answer twice: the same outcome again is `ok` and changes nothing.
        if (found.outcome === outcome) return { answer: { build, outcome } };
        // `Settled` carries the outcome the build has already.
        if (found.outcome !== null) return Machine.fail(new Settled({ outcome: found.outcome }));
        return {
          // The person who took an earlier attempt still has it.
          model: put(model, { ...found, state: found.by === null ? "ready" : "taken", outcome }),
          answer: { build, outcome },
          events: [
            last === 1
              ? ["finished", { build, outcome }]
              : ["finished-again", { build, outcome, attempt: last }],
          ],
        };
      },
    }),
    again: M.input({
      payload: { build: Schema.String, who: Schema.String },
      success: Schema.Struct({ build: Schema.String, attempt: Schema.Int }),
      error: Schema.Union([Unknown, Closed, Waiting, Passed]),
      run: (model, { build, who }) => {
        const found = find(model, build);
        if (found === undefined) return Machine.fail(new Unknown({ build }));
        if (found.state === "closed") return Machine.fail(new Closed());
        if (found.outcome === null) return Machine.fail(new Waiting());
        if (found.outcome === "passed") return Machine.fail(new Passed());
        const earlier = [...found.earlier, found.outcome];
        const attempt = earlier.length + 1;
        return {
          // `by` stays. The snooze is cleared.
          model: put(model, { ...found, state: "waiting", outcome: null, until: null, earlier }),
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
    build: M.output(Schema.NullOr(Shown), (model, { build }: { readonly build: string }) => {
      const found = find(model, build);
      if (found === undefined) return null;
      const { earlier: _, ...shown } = found;
      return shown;
    }),
    attempts: M.output(
      Schema.NullOr(
        Schema.Array(Schema.Struct({ attempt: Schema.Int, outcome: Schema.NullOr(Outcome) })),
      ),
      (model, { build }: { readonly build: string }) => {
        const found = find(model, build);
        if (found === undefined) return null;
        return [...found.earlier, found.outcome].map((outcome, i) => ({ attempt: i + 1, outcome }));
      },
    ),
    inbox: M.output(Listed, (model, { now }: { readonly now: number }) =>
      list(model, (found) => found.state === "ready" && !snoozedAt(found, now)),
    ),
    mine: M.output(Listed, (model, { who, now }: { readonly who: string; readonly now: number }) =>
      list(model, (found) => found.state === "taken" && found.by === who && !snoozedAt(found, now)),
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
    /** The result of attempt 1. Later ones are `finished-again`, so `finished` is still once per build. */
    finished: Schema.Struct({ build: Schema.String, outcome: Outcome }),
    "asked-again": Schema.Struct({
      build: Schema.String,
      who: Schema.String,
      attempt: Schema.Int,
    }),
    "finished-again": Schema.Struct({
      build: Schema.String,
      outcome: Outcome,
      attempt: Schema.Int,
    }),
    taken: Schema.Struct({ build: Schema.String, who: Schema.String }),
    snoozed: Schema.Struct({ build: Schema.String, until: Schema.Int }),
    closed: Schema.Struct({ build: Schema.String, by: Schema.String }),
  },
});

/** What each question needs in its argument. `open.ts` checks this before it reads. */
export const questions: Record<string, Schema.Top> = {
  build: Schema.Struct({ build: Schema.String }),
  attempts: Schema.Struct({ build: Schema.String }),
  inbox: Schema.Struct({ now: Schema.Number }),
  mine: Schema.Struct({ who: Schema.String, now: Schema.Number }),
  waiting: Schema.Unknown,
};
