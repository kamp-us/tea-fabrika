// W1 and W3, the watch laws of the CI service over the memory host and a memory ledger: watch answers and `Read.slots` changes. Each draws its whole
// class. The world they run in and how a law waits for CI's fiber: `CI.world.test-support.ts`; CI's other laws: the other `CI.<group>.test.ts` files. They
// run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Array as Arr, Effect, Equal, Option, Result } from "effect";

import { type Build } from "./Build.ts";
import { askedBuilds, follow, settled, foldEntries, plays } from "./CI.test-support.ts";
import * as CI from "./CI.ts";
import {
  world,
  stored,
  play,
  watchOf,
  part,
  waitHeads,
  caughtUp,
  allEqual,
  heldOf,
} from "./CI.world.test-support.ts";
import { Read } from "./Read.ts";
import { startedValues } from "./Settings.test-support.ts";
import { historyTexture } from "./Slots.test-support.ts";
import type { Slots } from "./Slots.ts";

/** Each value but those Equal to the one before it. */
const dropRepeats = <A>(items: ReadonlyArray<A>): ReadonlyArray<A> =>
  items.filter((item, index) => index === 0 || !Equal.equals(item, items[index - 1]));

// W1. Plant: drop `Stream.changes`: (ag) red; give nothing until the stream first grows: (ag) red; grow from `Slots.empty` after each wait, so earlier
// facts are lost: (ag) red.
it.effect.prop(
  "W1 watch: for a played history and a watcher joining before any fact, in the middle or after the last, the answers a watch of Read.build and of Read.slots gives are exactly the answers get would give at each head it folded at, each one equal to the one before dropped, the first at the join before the stream grows; and it never ends by itself",
  { drawn: historyTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const played of plays(drawn)) {
        const values = yield* startedValues(played.raw);
        const count = played.calls.length;
        const mid = 1 + (Arr.getUnsafe(drawn.rolls, 0) % Math.max(1, count - 1));

        const joins = [
          { at: 0, kind: "slots" },
          { at: mid, kind: "slots" },
          { at: mid, kind: "build" },
          { at: count, kind: "build" },
        ] as const;

        for (const join of joins) {
          const asked = askedBuilds(part(played, 0, join.at));
          const build = asked[Arr.getUnsafe(drawn.rolls, 1) % Math.max(1, asked.length)];
          const label = `${played.name}, ${join.kind} joined after call ${join.at} of ${count}`;
          const problems: Array<string> = [];

          if (join.kind === "build" && build === undefined) {
            return expect.unreachable(`${label}: a build asked before the join`);
          }

          const read: Read<Build | Slots, unknown> =
            join.kind === "slots" || build === undefined ? Read.slots : Read.build(build);

          const seen = yield* Effect.scoped(
            Effect.gen(function* () {
              yield* play(part(played, 0, join.at), problems);
              const at = (yield* stored).length;
              const reader = yield* follow(watchOf(read));
              const first = yield* settled(() => reader.items.length > 0);
              const firstHeads = yield* waitHeads;
              yield* play(part(played, join.at), problems);
              const caught = yield* caughtUp;

              return {
                at,
                first,
                firstHeads,
                caught,
                items: [...reader.items],
                heads: yield* waitHeads,
                entries: yield* stored,
                ended: yield* reader.ended,
              };
            }),
          ).pipe(Effect.provide(world(values, heldOf(played))));

          const wanted = dropRepeats(
            seen.heads.map((head) =>
              Result.getOrThrow(read.answer(foldEntries(seen.entries.slice(0, head), values))),
            ),
          );

          expect(problems, `${label}: the play`).toEqual([]);
          expect(
            [seen.first, seen.firstHeads[0]],
            `${label}: the first answer comes at the join, before it grows`,
          ).toEqual([true, seen.at]);
          expect(seen.caught, `${label}: the watcher reads to the head`).toBe(true);
          expect(
            allEqual(seen.items, wanted),
            `${label}: the answers are get's at each head, repeats dropped (${seen.items.length} for ${wanted.length})`,
          ).toBe(true);
          expect(Option.isNone(seen.ended), `${label}: a watch never ends by itself`).toBe(true);
        }
      }
    }),
  { arbitrary: { runs: 20 }, timeout: 120_000 },
);

// W3. Plant: answer Read.slots from the layer's first fold: (ab) red.
it.effect.prop(
  "W3 Read.slots changes: a watch of Read.slots gives a new Slots as builds are asked for, seated, end and are canceled, the last each time Equal to get(Read.slots) at that head",
  { drawn: historyTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const played of plays(drawn)) {
        const values = yield* startedValues(played.raw);
        const problems: Array<string> = [];

        const seen = yield* Effect.scoped(
          Effect.gen(function* () {
            const reader = yield* follow(watchOf(Read.slots));
            const kinds = new Set<string>();

            for (const [index, call] of played.calls.entries()) {
              yield* play(part(played, index, index + 1), problems);

              if (!(yield* caughtUp)) {
                problems.push(`call ${index}: the watcher did not read to the head`);
              }

              const now = yield* CI.CI.use((ci) => ci.get(Read.slots));
              const last = reader.items.at(-1);

              if (last === undefined || !Equal.equals(last, now)) {
                problems.push(
                  `after call ${index} (${call.play.kind}): the last answer is not get(Read.slots)`,
                );
              }

              for (const build of askedBuilds(played)) {
                Option.map(now.build(build), (each) => kinds.add(each._tag));
              }
            }

            return { kinds, items: reader.items.length };
          }),
        ).pipe(Effect.provide(world(values, heldOf(played))));

        expect(problems, played.name).toEqual([]);

        if (played.name === "drawn") {
          expect(
            ["Running", "Canceled"].every((each) => seen.kinds.has(each)) &&
              (seen.kinds.has("Passed") || seen.kinds.has("Failed")),
            `${played.name}: builds were asked for, seated, ended and canceled`,
          ).toBe(true);
        }
      }
    }),
  { arbitrary: { runs: 40 }, timeout: 120_000 },
);
