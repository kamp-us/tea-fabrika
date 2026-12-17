// Ticket 2907, L11: the kept folds of one service life, on a stand-in log in memory. Each move may
// append to one stream and then reads another through `Kept`. The oracle is this file's own log and
// its own list of the keys used last, never `Kept`'s map. Plants (run once, never kept): never drop a
// key; drop the newest key, not the oldest; a use does not move its key to the end.
import { expect, it } from "@effect/vitest";
import * as fc from "fast-check";

import type { Entry } from "../../ledger/Log.ts";
import * as Kept from "./kept.ts";

const RUNS = { seed: 119120, numRuns: 300 };

/** One move: maybe one append to a stream, then one read of a stream through `Kept`. */
const Move = fc.record({
  append: fc.option(fc.integer({ min: 0, max: 7 }), { nil: undefined }),
  use: fc.integer({ min: 0, max: 7 }),
});

const Case = fc.record({
  capacity: fc.integer({ min: 1, max: 4 }),
  moves: fc.array(Move, { minLength: 1, maxLength: 60 }),
});

const stream = (key: number) => `job:t${key}`;

/** A stand-in entry: only `stream`, `id` and `rev` mean anything here. */
const entry = (name: string, rev: number): Entry => ({
  id: `${name}/${rev}`,
  stream: name,
  pos: rev,
  rev,
  arrivedAt: rev,
  by: "brain",
  for: "person",
  sentAt: "2026-01-01T00:00:00.000Z",
  seen: 0,
  parent: null,
  traceId: "0123456789abcdef0123456789abcdef",
  build: "test",
  _tag: "requested",
  body: {},
});

it("L11: Kept answers what a fold from rev 0 answers, and reads past the kept rev for exactly the capacity most recently used keys", () => {
  fc.assert(
    fc.property(Case, ({ capacity, moves }) => {
      const log = new Map<string, Array<Entry>>();
      let head = 0;
      /** Every read `Kept` asked for, in order. */
      const asked: Array<{ readonly stream: string; readonly after: number }> = [];

      const read = (name: string, after: number) => {
        asked.push({ stream: name, after });

        return (log.get(name) ?? []).filter((e) => e.rev > after);
      };

      // The fold is the list of revs folded, so a row folded twice or skipped shows.
      const kept = Kept.make<ReadonlyArray<number>>(capacity, [], (value, e) => [...value, e.rev]);
      /** The oracle's own memory: each kept key's last rev, least recently used first. */
      let recent: Array<{ readonly key: number; readonly rev: number }> = [];

      for (const move of moves) {
        if (move.append !== undefined) {
          const name = stream(move.append);
          log.set(name, [...(log.get(name) ?? []), entry(name, ++head)]);
        }

        const name = stream(move.use);
        const whole = log.get(name) ?? [];
        const before = recent.find((r) => r.key === move.use);
        asked.length = 0;

        const fold = kept.committed(read, `t${move.use}`, name);

        expect(fold, "the fold a fold from rev 0 makes").toEqual({
          rev: whole.at(-1)?.rev ?? 0,
          value: whole.map((e) => e.rev),
        });
        expect(
          asked,
          "one read, past the kept rev for a kept key and past 0 for any other",
        ).toEqual([{ stream: name, after: before?.rev ?? 0 }]);

        // An empty stream takes no slot; a use moves its key to the end; past capacity the first goes.
        if (whole.length > 0) {
          recent = [
            ...recent.filter((r) => r.key !== move.use),
            { key: move.use, rev: fold.rev },
          ].slice(-capacity);
        }
      }
    }),
    RUNS,
  );
});
