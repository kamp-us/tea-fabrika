// N1 and N2, the endings laws of the CI service over the memory host and a memory ledger. Each draws its whole class. The world they run in and how a
// law waits for CI's fiber: `CI.world.test-support.ts`; CI's other laws: the other `CI.<group>.test.ts` files. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Array as Arr, DateTime, Effect, Exit, Layer, Option, Schema, Stream } from "effect";

import { type Numbered } from "./Build.ts";
import { asBuildId, buildText, commitsFrom } from "./BuildHost.test-support.ts";
import { HostCanceled, HostEnded } from "./BuildHost.ts";
import {
  type Followed,
  follow,
  Say,
  sayingHost,
  settled,
  plays,
  recording,
  Watched,
  watchedLedger,
} from "./CI.test-support.ts";
import * as CI from "./CI.ts";
import {
  RUNS,
  REPOSITORY,
  STREAM,
  hostCalls,
  world,
  request,
  get,
  stored,
  ask,
  said,
  tagSaid,
  play,
  endingsOf,
  part,
  allEqual,
  heldOf,
} from "./CI.world.test-support.ts";
import { type CiUnavailable } from "./Errors.ts";
import { Canceled as CanceledFact, Ended, toEntry } from "./Fact.ts";
import * as MemoryBuildHost from "./MemoryBuildHost.ts";
import { startedValues } from "./Settings.test-support.ts";
import { endings, endingSettings, endingTexture, historyTexture } from "./Slots.test-support.ts";

/** The builds of each ending fact on a stream, in the order kept. */
const endingBuilds = (entries: ReadonlyArray<{ readonly type: string; readonly body: unknown }>) =>
  entries.flatMap((entry) =>
    entry.type === "Ended" || entry.type === "Canceled"
      ? [Schema.decodeUnknownSync(Schema.Struct({ build: Schema.String }))(entry.body).build]
      : [],
  );

// N1. Plant: number by the Ledger's revision, so seats leave gaps: (aj) red; resume at n, not after it: (aj) red; give every ending of each fold again,
// with no running count: (aj) red.
it.effect.prop(
  "N1 endings: over a played history, endings(none) gives each ending once, numbered 1 to k with no gap, in the order kept; endings(some(n)) gives exactly those after n; a reader that stops after a drawn number and resumes after its last number sees what a reader that never stopped saw; an ending kept while it reads arrives; and it never ends by itself",
  { drawn: historyTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const played of plays(drawn)) {
        const values = yield* startedValues(played.raw);
        const problems: Array<string> = [];
        const model = played.calls.filter((call) => call.play.kind !== "request").length;
        const join = 1 + played.calls.findIndex((call) => call.play.kind !== "request");
        const stopAfter = 1 + (Arr.getUnsafe(drawn.rolls, 2) % Math.max(1, model));

        const seen = yield* Effect.scoped(
          Effect.gen(function* () {
            yield* play(part(played, 0, join), problems);
            const always = yield* follow(endingsOf(0));
            const stopping = yield* follow(endingsOf(0).pipe(Stream.take(stopAfter)));
            let resumed: Followed<Numbered, CiUnavailable> | undefined = undefined;

            for (let index = join; index <= played.calls.length; index += 1) {
              if (resumed === undefined && Option.isSome(yield* stopping.ended)) {
                const last = stopping.items.at(-1)?.number ?? 0;
                resumed = yield* follow(endingsOf(last));
              }

              if (index < played.calls.length) {
                yield* play(part(played, index, index + 1), problems);
              }
            }

            for (let tries = 0; tries < 100 && Option.isNone(yield* stopping.ended); tries += 1) {
              yield* Effect.yieldNow;
            }

            if (resumed === undefined) {
              resumed = yield* follow(endingsOf(stopping.items.at(-1)?.number ?? 0));
            }

            const entries = yield* stored;
            const kept = endingBuilds(entries);
            yield* settled(() => always.items.length >= kept.length);
            yield* settled(
              () =>
                resumed !== undefined &&
                stopping.items.length + resumed.items.length >= kept.length,
            );
            yield* settled(() => false, 10);

            // A late reader after each number: none, each number reached, the last and one past it.
            const late: Array<ReadonlyArray<unknown>> = [];

            for (let after = 0; after <= kept.length + 1; after += 1) {
              const reader = yield* follow(endingsOf(after));
              yield* settled(() => reader.items.length >= Math.max(0, kept.length - after));
              yield* settled(() => false, 5);
              late.push([...reader.items]);
            }

            const gets = yield* Effect.forEach(kept, (build) => Effect.exit(get(build)));

            return {
              kept,
              always: [...always.items],
              stopping: [...stopping.items],
              resumed: [...(resumed?.items ?? [])],
              late,
              gets,
              still:
                Option.isNone(yield* always.ended) &&
                (resumed === undefined || Option.isNone(yield* resumed.ended)),
            };
          }),
        ).pipe(Effect.provide(world(values, heldOf(played))));

        const label = played.name;

        expect(problems, `${label}: the play`).toEqual([]);
        expect(
          seen.kept.length,
          `${label}: the stream keeps one ending for each ended or canceled build`,
        ).toBe(model);
        expect(
          seen.always.map((item) => [item.number, item.ending.build]),
          `${label}: each ending once, numbered 1 to k, in the order kept`,
        ).toEqual(seen.kept.map((build, index) => [index + 1, build]));
        expect(
          allEqual(
            seen.always.map((item) => item.ending),
            seen.gets.map((each) => (Exit.isSuccess(each) ? each.value : undefined)),
          ),
          `${label}: each ending is where its build stands`,
        ).toBe(true);
        expect(seen.stopping.length, `${label}: the stopping reader read its drawn number`).toBe(
          stopAfter,
        );
        expect(
          allEqual([...seen.stopping, ...seen.resumed], seen.always),
          `${label}: a reader that stops and resumes after its last number sees what one that never stopped saw`,
        ).toBe(true);

        for (const [after, items] of seen.late.entries()) {
          expect(
            allEqual(items, seen.always.slice(after)),
            `${label}: endings after ${after}`,
          ).toBe(true);
        }

        expect(seen.still, `${label}: endings never end by themselves`).toBe(true);
      }
    }),
  { arbitrary: { runs: 50 }, timeout: 120_000 },
);

// N2 and C10, amended. Plant: key `Canceled` under its own id, so an end after a cancel lands too: (ak) red; keep a cancel of any build on record: (ak) red;
// skip the round after a cancel: (ak) red.
it.effect.prop(
  "N2 an ending never changes, and the fiber keeps a host's cancel: a host's cancel of a running build is kept once as Canceled by person and seats the next waiting build; a cancel and an end of one build in either order, or the same cancel twice, change no ending, write nothing new and log no warning; another writer's ending of a canceled build is refused; two readers at different times give equal items for equal numbers",
  { drawn: endingTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const raw = { ...endingSettings(drawn), slots: 2 };
      const values = yield* startedValues(raw);
      const commit = Arr.getUnsafe(commitsFrom(drawn.commit, 1), 0);
      const klass = Arr.getUnsafe(raw.classes, 0);
      const id = (label: string) => `${drawn.pool.slice(0, 20)}.${label}`;
      const [one, two, three] = [
        buildText(id("one")),
        buildText(id("two")),
        buildText(id("three")),
      ];
      const report = Arr.getUnsafe(endings(drawn), 0).report;
      const other = Object.fromEntries(
        raw.jobs.map((job) => [
          job.name,
          report[job.name] === "passed" ? ("failed" as const) : ("passed" as const),
        ]),
      );
      const logs = recording();

      const seen = yield* Effect.scoped(
        Effect.gen(function* () {
          const { say } = yield* Say;
          const watched = yield* Watched;
          const at = yield* DateTime.now;
          const state = (build: string) => Effect.map(Effect.exit(get(build)), tagSaid);

          const until = (build: string, tags: ReadonlyArray<string>) =>
            Effect.gen(function* () {
              for (let tries = 0; tries < 100 && !tags.includes(yield* state(build)); tries += 1) {
                yield* Effect.yieldNow;
              }

              return yield* state(build);
            });

          yield* request(ask(commit, klass), id("one"));
          yield* request(ask(commit, klass), id("two"));
          yield* request(ask(commit, klass), id("three"));
          const before = [yield* state(one), yield* state(two), yield* state(three)];

          yield* say(new HostCanceled({ build: asBuildId(one), at }));
          const canceled = yield* until(one, ["Canceled"]);
          const seated = yield* until(three, ["Running"]);
          const early = yield* follow(endingsOf(0));
          yield* settled(() => early.items.length >= 1);

          // Another writer's ending of the canceled build: the Ledger keeps one ending of either kind for it.
          const { id: endedId, entry } = toEntry(
            Ended.make({ build: asBuildId(one), jobs: report }),
          );
          const foreign = yield* Effect.exit(watched.inner.append(STREAM, endedId, entry));

          yield* say(new HostEnded({ build: asBuildId(one), at, jobs: report }));
          yield* say(new HostCanceled({ build: asBuildId(one), at }));
          yield* say(new HostEnded({ build: asBuildId(two), at, jobs: report }));
          const ended = yield* until(two, ["Passed", "Failed"]);
          yield* say(new HostCanceled({ build: asBuildId(two), at }));
          yield* say(new HostEnded({ build: asBuildId(two), at, jobs: other }));
          yield* say(new HostCanceled({ build: asBuildId(three), at }));
          yield* say(new HostCanceled({ build: asBuildId(three), at }));
          yield* until(three, ["Canceled"]);
          yield* settled(() => false, 20);

          const late = yield* follow(endingsOf(0));
          yield* settled(() => late.items.length >= 3 && early.items.length >= 3);
          yield* settled(() => false, 5);

          return {
            before,
            canceled,
            seated,
            ended,
            foreign: said(foreign),
            after: [yield* state(one), yield* state(two), yield* state(three)],
            early: [...early.items],
            late: [...late.items],
            kept: yield* stored,
          };
        }),
      ).pipe(
        Effect.provide(
          CI.layer(values, REPOSITORY).pipe(
            Layer.provideMerge(watchedLedger(values, STREAM, hostCalls)),
            Layer.provideMerge(sayingHost),
            Layer.provideMerge(MemoryBuildHost.layer([commit])),
            Layer.provide(logs.layer),
          ),
        ),
      );

      const under = (build: string) =>
        seen.kept.filter(
          (entry) =>
            entry.id ===
            toEntry(CanceledFact.make({ build: asBuildId(build), canceler: "person" })).id,
        );

      expect(seen.before, "two builds run and one waits").toEqual([
        "Running",
        "Running",
        "Waiting",
      ]);
      expect(
        [seen.canceled, seen.seated],
        "a host's cancel is kept, and the waiting build is seated",
      ).toEqual(["Canceled", "Running"]);
      expect(seen.foreign, "another writer's ending of the canceled build is refused").toBe(
        "IdReused",
      );
      expect(seen.after, "a later end or cancel changes no ending").toEqual([
        "Canceled",
        seen.ended,
        "Canceled",
      ]);
      expect(
        [one, two, three].map((build) => under(build).map((entry) => entry.type)),
        "each build keeps one ending, the first, under its ending's id",
      ).toEqual([["Canceled"], ["Ended"], ["Canceled"]]);
      expect(
        under(one).map((entry) => entry.body),
        "the cancel is a person's",
      ).toEqual([{ build: one, canceler: "person" }]);
      expect(
        under(two).map((entry) => (entry.body as { readonly jobs?: unknown }).jobs),
        "the end keeps its first report",
      ).toEqual([report]);
      expect(
        seen.late.map((item) => [item.number, item.ending._tag, item.ending.build]),
        "the endings, numbered in the order kept",
      ).toEqual([
        [1, "Canceled", one],
        [2, seen.ended, two],
        [3, "Canceled", three],
      ]);
      expect(
        allEqual(seen.early, seen.late),
        "two readers at different times give equal items",
      ).toBe(true);
      expect(
        logs.lines.filter((line) => line.level !== "Debug" && line.level !== "Info"),
        "and no warning",
      ).toEqual([]);
    }),
  RUNS,
);
