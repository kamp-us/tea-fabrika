/**
 * The build inbox: the code. One saved value, `builds`, holds every build by name.
 *
 * Each input handler has the same shape: look the build up, go down the failures in the order of the table in
 * `../../SPEC.md` (the first that applies wins), then the "same again, change nothing" case, then the change and its
 * announcement. A failure is returned before anything is written, so a failed input changes nothing.
 */
import { Effect, Schema } from "effect";

import { State } from "../../../../candidate2/kalfa.ts";
import {
  BadTime,
  Build,
  Closed,
  Inbox,
  Known,
  NotYours,
  Passed,
  Settled,
  Stale,
  Taken,
  Unknown,
  Waiting,
} from "./contract.ts";

/** Names sort by code unit, as the spec asks. */
const byName = (a: { readonly build: string }, b: { readonly build: string }) =>
  a.build < b.build ? -1 : a.build > b.build ? 1 : 0;
/** A build is snoozed at `now` when it has an `until` greater than `now`. */
const snoozedAt = (build: Build, now: number) => build.until !== null && build.until > now;
/** The number of the newest attempt, counted from 1. */
const newest = (build: Build) => build.earlier.length + 1;
/** The lines of a list: the chosen builds, by name. Only builds with a result are ever chosen. */
const lines = (chosen: ReadonlyArray<Build>) =>
  chosen
    .toSorted(byName)
    .flatMap(({ build, outcome }) => (outcome === null ? [] : [{ build, outcome }]));

export const InboxLive = Inbox.toLayer(
  Effect.gen(function* () {
    const builds = yield* State.make("builds", {
      schema: Schema.Record(Schema.String, Build),
      defaultValue: () => ({}),
    });
    /** One build, or `undefined` when it was never asked. */
    const find = (name: string) =>
      Effect.map(State.get(builds), (all) => (Object.hasOwn(all, name) ? all[name] : undefined));
    const all = Effect.map(State.get(builds), (all) => Object.values(all));
    /** Saves a build over the one of the same name. */
    const put = (next: Build) => State.update(builds, (all) => ({ ...all, [next.build]: next }));

    return {
      outputs: {},
      reads: {
        build: ({ build }) =>
          Effect.map(find(build), (found) => {
            if (found === undefined) return null;
            // A read's answer is not cut down to its schema, so what is only kept is taken out here.
            const { earlier: _, ...shown } = found;
            return shown;
          }),
        attempts: ({ build }) =>
          Effect.map(find(build), (found) =>
            found === undefined
              ? null
              : [...found.earlier, found.outcome].map((outcome, i) => ({
                  attempt: i + 1,
                  outcome,
                })),
          ),
        inbox: ({ now }) =>
          Effect.map(all, (all) =>
            lines(all.filter((build) => build.state === "ready" && !snoozedAt(build, now))),
          ),
        mine: ({ now, who }) =>
          Effect.map(all, (all) =>
            lines(
              all.filter(
                (build) => build.state === "taken" && build.by === who && !snoozedAt(build, now),
              ),
            ),
          ),
        waiting: () =>
          Effect.map(all, (all) =>
            all
              .filter((build) => build.state === "waiting")
              .map(({ build }) => build)
              .toSorted(),
          ),
      },
      inputs: {
        ask: Effect.fnUntraced(function* ({ build, who }) {
          const found = yield* find(build);
          if (found !== undefined) return yield* new Known({ state: found.state });
          yield* put({
            build,
            who,
            state: "waiting",
            outcome: null,
            by: null,
            until: null,
            earlier: [],
          });
          yield* Inbox.emit("asked", { build, who });
          return { build };
        }),
        result: Effect.fnUntraced(function* ({ attempt = 1, build, outcome }) {
          const found = yield* find(build);
          if (found === undefined) return yield* new Unknown({ build });
          if (found.state === "closed") return yield* new Closed();
          const last = newest(found);
          if (attempt !== last) {
            // An old attempt may repeat its own outcome. Anything else is too late.
            if (found.earlier[attempt - 1] === outcome) return { build, outcome };
            return yield* new Stale({ attempt: last });
          }
          if (found.outcome !== null && found.outcome !== outcome)
            return yield* new Settled({ outcome: found.outcome });
          // The runner may answer twice.
          if (found.outcome === outcome) return { build, outcome };
          // The person who took an earlier attempt still has it.
          yield* put({ ...found, state: found.by === null ? "ready" : "taken", outcome });
          if (last === 1) yield* Inbox.emit("finished", { build, outcome });
          else yield* Inbox.emit("finished-again", { build, outcome, attempt: last });
          return { build, outcome };
        }),
        again: Effect.fnUntraced(function* ({ build, who }) {
          const found = yield* find(build);
          if (found === undefined) return yield* new Unknown({ build });
          if (found.state === "closed") return yield* new Closed();
          if (found.outcome === null) return yield* new Waiting();
          if (found.outcome === "passed") return yield* new Passed();
          const earlier = [...found.earlier, found.outcome];
          const attempt = earlier.length + 1;
          // `by` stays. The snooze is cleared.
          yield* put({ ...found, state: "waiting", outcome: null, until: null, earlier });
          yield* Inbox.emit("asked-again", { build, who, attempt });
          return { build, attempt };
        }),
        take: Effect.fnUntraced(function* ({ build, who }) {
          const found = yield* find(build);
          if (found === undefined) return yield* new Unknown({ build });
          if (found.state === "closed") return yield* new Closed();
          if (found.state === "waiting") return yield* new Waiting();
          if (found.by !== null && found.by !== who) return yield* new Taken({ by: found.by });
          if (found.by === who) return { build, who };
          yield* put({ ...found, state: "taken", by: who });
          yield* Inbox.emit("taken", { build, who });
          return { build, who };
        }),
        snooze: Effect.fnUntraced(function* ({ build, until, who }) {
          const found = yield* find(build);
          if (found === undefined) return yield* new Unknown({ build });
          if (found.state === "closed") return yield* new Closed();
          if (found.state === "waiting") return yield* new Waiting();
          if (found.by !== null && found.by !== who) return yield* new NotYours({ by: found.by });
          if (!Number.isInteger(until) || until < 0) return yield* new BadTime({ until });
          if (found.until === until) return { build, until };
          yield* put({ ...found, until });
          yield* Inbox.emit("snoozed", { build, until });
          return { build, until };
        }),
        close: Effect.fnUntraced(function* ({ build, who }) {
          const found = yield* find(build);
          if (found === undefined) return yield* new Unknown({ build });
          // Closing a closed build is fine, whoever sends it.
          if (found.state === "closed") return { build };
          // Anyone may close a waiting build, also one that waits again and has a holder.
          if (found.state === "taken" && found.by !== null && found.by !== who)
            return yield* new NotYours({ by: found.by });
          // The close keeps `who`, `outcome` and `by` (the taker), and clears the snooze.
          yield* put({ ...found, state: "closed", until: null });
          yield* Inbox.emit("closed", { build, by: who });
          return { build };
        }),
      },
    };
  }),
);
