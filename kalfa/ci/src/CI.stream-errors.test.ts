// W2 and N3, the twin laws on how a watch and the endings end on a failure of the CI service over the memory host and a memory ledger. Each draws its
// whole class. The world they run in and how a law waits for CI's fiber: `CI.world.test-support.ts`; CI's other laws: the other `CI.<group>.test.ts` files.
// They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import { Array as Arr, Effect, Exit, Option, Predicate, Stream } from "effect";

import { type Build } from "./Build.ts";
import { asBuildId, buildText, commitsFrom } from "./BuildHost.test-support.ts";
import {
  follow,
  settled,
  failures,
  repeatSettings,
  repeatTexture,
  Watched,
} from "./CI.test-support.ts";
import * as CI from "./CI.ts";
import {
  RUNS,
  STREAM,
  world,
  request,
  ask,
  failure,
  said,
  watchOf,
  endingsOf,
  caughtUp,
  withMicrotasks,
} from "./CI.world.test-support.ts";
import { toEntry } from "./Fact.ts";
import { Read } from "./Read.ts";
import { startedValues } from "./Settings.test-support.ts";
import type * as Settings from "./Settings.ts";
import { requestFact, toRequest } from "./Slots.test-support.ts";
import type { Slots } from "./Slots.ts";

/** Every way a read or a wait fails a stream of CI's, before its first answer and after some, and a foreign `Canceled` CI cannot decode: the plan's (ah) and (ai). */
const troubles = () => [
  ...failures().flatMap((failure) => [
    {
      label: `the first read fails with ${failure._tag}`,
      before: { read: failure },
      later: undefined,
      failure,
    },
    {
      label: `the first wait fails with ${failure._tag}`,
      before: { wait: failure },
      later: undefined,
      failure,
    },
    {
      label: `a later read fails with ${failure._tag}`,
      before: {},
      later: { read: failure },
      failure,
    },
    {
      label: `a later wait fails with ${failure._tag}`,
      before: {},
      later: { wait: failure },
      failure,
    },
  ]),
  {
    label: "a foreign Canceled CI cannot decode",
    before: {},
    later: "foreign" as const,
    failure: undefined,
  },
];

/** Follows a stream of CI's through one trouble: a request first, then the trouble, then another writer's fact to wake it; answers how it ended. */
const troubled = <A, E>(
  stream: Stream.Stream<A, E, CI.CI>,
  trouble: ReturnType<typeof troubles>[number],
  raw: Settings.Values,
  commit: CommitId,
  id: string,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const watched = yield* Watched;
      yield* request(ask(commit, Arr.getUnsafe(raw.classes, 0)), id);
      yield* watched.trouble(trouble.before);
      const reader = yield* follow(stream);
      yield* settled(() => reader.items.length > 0, 20);

      if (trouble.later !== undefined) {
        yield* caughtUp;
        yield* watched.trouble(trouble.later === "foreign" ? {} : trouble.later);

        const { id: other, entry } =
          trouble.later === "foreign"
            ? { id: `${id}.foreign`, entry: { type: "Canceled", body: { build: 7 } } }
            : toEntry(requestFact(`${id}.other`, commit, Arr.getUnsafe(raw.classes, 0), raw.jobs));

        yield* Effect.orDie(watched.inner.append(STREAM, toRequest(other), entry));
      }

      for (let tries = 0; tries < 100 && Option.isNone(yield* reader.ended); tries += 1) {
        yield* Effect.yieldNow;
      }

      return { items: reader.items.length, ended: yield* reader.ended };
    }),
  );

/** How a followed stream ended: its error's tag and its reason's tag, the reason itself, or a word. */
const endedWith = <E>(ended: Option.Option<Exit.Exit<void, E>>) =>
  Option.match(ended, {
    onNone: () => ({ said: "still reading", reason: undefined }),
    onSome: (exit) => {
      const error = failure(exit);

      return {
        said: said(exit),
        reason: Predicate.hasProperty(error, "reason") ? error.reason : undefined,
      };
    },
  });

// W2. Plant: retry `wait` inside the stream: (ah) red; skip an undecodable `Canceled`: (ai) red.
it.effect.prop(
  "W2 watch's errors: a watch of Read.build of a build not on record fails NoSuchBuild first; each failure of read or wait, before the first answer or after some, ends the watch as CiUnavailable with that failure as its reason; a foreign Canceled CI cannot decode ends it as CiUnavailable with BadRow; no other error comes out",
  { drawn: repeatTexture },
  ({ drawn }) =>
    withMicrotasks(
      Effect.gen(function* () {
        const raw = repeatSettings(drawn);
        const values = yield* startedValues(raw);
        const commit = Arr.getUnsafe(commitsFrom(drawn.commits, 1), 0);
        const id = `${drawn.pool.slice(0, 30)}.watched`;

        const stranger = yield* Effect.scoped(
          Effect.gen(function* () {
            const reader = yield* follow(
              watchOf(Read.build(asBuildId(buildText(`${id}.stranger`)))),
            );
            yield* settled(() => false, 20);

            return endedWith(yield* reader.ended).said;
          }),
        ).pipe(Effect.provide(world(values, [commit])));

        expect(stranger, "a watch of a build not on record").toBe("NoSuchBuild");

        for (const trouble of troubles()) {
          for (const read of [Read.build(asBuildId(buildText(id))), Read.slots] as const) {
            const seen = yield* troubled(
              watchOf<Build | Slots, unknown>(read),
              trouble,
              values,
              commit,
              id,
            ).pipe(Effect.provide(world(values, [commit])));

            const ended = endedWith(seen.ended);

            expect(ended.said, `${trouble.label}: the watch ends`).toBe(
              trouble.failure === undefined
                ? "CiUnavailable BadRow"
                : `CiUnavailable ${trouble.failure._tag}`,
            );

            if (trouble.failure !== undefined) {
              expect(ended.reason, `${trouble.label}: the reason is the failure itself`).toBe(
                trouble.failure,
              );
            }

            expect(
              seen.items > 0,
              `${trouble.label}: an answer came first exactly when the first read worked`,
            ).toBe(!("read" in trouble.before));
          }
        }
      }),
    ),
  RUNS,
);

// N3. Plant: retry `wait` inside the stream: (ah) red.
it.effect.prop(
  "N3 endings' errors: each failure of read or wait, before the first item or after some, ends endings as CiUnavailable with that failure as its reason; a foreign Canceled CI cannot decode ends it with BadRow; no other error comes out",
  { drawn: repeatTexture },
  ({ drawn }) =>
    withMicrotasks(
      Effect.gen(function* () {
        const raw = repeatSettings(drawn);
        const values = yield* startedValues(raw);
        const commit = Arr.getUnsafe(commitsFrom(drawn.commits, 1), 0);
        const id = `${drawn.pool.slice(0, 30)}.endings`;

        for (const trouble of troubles()) {
          for (const after of [0, 1]) {
            const seen = yield* troubled(endingsOf(after), trouble, values, commit, id).pipe(
              Effect.provide(world(values, [commit])),
            );

            const ended = endedWith(seen.ended);

            expect(ended.said, `${trouble.label}, after ${after}: endings end`).toBe(
              trouble.failure === undefined
                ? "CiUnavailable BadRow"
                : `CiUnavailable ${trouble.failure._tag}`,
            );

            if (trouble.failure !== undefined) {
              expect(ended.reason, `${trouble.label}: the reason is the failure itself`).toBe(
                trouble.failure,
              );
            }
          }
        }
      }),
    ),
  RUNS,
);
