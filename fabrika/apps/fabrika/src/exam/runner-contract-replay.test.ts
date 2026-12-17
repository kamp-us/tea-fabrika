// P8, fabrika/. Real P11/P12 regressions: p25's replay of saved mail. Accepted history is never
// re-refused, and saved mail with a bad shape is refused and kept. The runner contract laws run in four
// files by law group (ticket 2814): refusals (runner-contract.test.ts), replay, crash and delivery. All
// four share runner-contract.test-support.ts.
// Source: fabrika/packages/libfabrika/src/app/runner.test.ts at 9b48d622b5d4.
import { expect, it } from "@effect/vitest";
import { Array as Arr, Effect } from "effect";

import {
  BAD,
  BadMsgCases,
  badInput,
  build,
  empty,
  fresh,
  incoming,
  makeProgram,
  opts,
  patches,
  ReplayCases,
  replayRefuse,
  unchanged,
  world,
} from "./runner-contract.test-support.ts";

it.effect.prop(
  "p25: accepted replay never calls refuse and original retries survive later saves",
  { bodies: ReplayCases },
  ({ bodies }) =>
    Effect.gen(function* () {
      const spy = { calls: 0 };
      const w = yield* world(makeProgram(() => replayRefuse(spy)));
      const placed = [];

      for (const [i, body] of bodies.entries()) {
        const m = incoming(i + 1, body, i);
        const saved = yield* w.append(m);

        if (saved._tag !== "placed") {
          return yield* Effect.die("exam seed did not append");
        }

        placed.push({ id: m.id, rev: saved.rev, pos: saved.pos });
      }

      // Mail alone is not acceptance. Persist accepted placings and the checkpoint before them.
      yield* w.store.save(
        { saved: { v: 1, build, model: empty, after: 0 }, turn: null, cmds: [] },
        placed,
      );
      const runner = yield* w.runner();
      expect((yield* runner.open("watcher")).view).toEqual({
        body: bodies.at(-1) ?? "",
        version: bodies.length,
      });

      for (const [i, body] of bodies.entries()) {
        const result = yield* runner.msg(incoming(i + 1, body, i));
        expect(result).toEqual({ _tag: "accepted", rev: placed[i]?.rev, pos: placed[i]?.pos });
      }

      expect(spy.calls).toBe(0);
      expect(yield* w.rows()).toHaveLength(bodies.length);
      expect(w.calls).toEqual([]);
    }),
  { ...opts, timeout: 60_000 },
);

it.effect.prop(
  "p22/p25: saved mail with a bad shape is refused on replay, kept in the inbox, and replay goes on past it",
  { c: BadMsgCases },
  ({ c }) =>
    Effect.gen(function* () {
      const spy = { calls: 0 };

      const w = yield* world(
        makeProgram(() => {
          spy.calls++;

          return null;
        }),
      );

      const runner = yield* w.runner();
      const before = (yield* runner.open("watcher-1")).view;
      w.updates.length = 0;

      // Mail, not accepted: each letter reaches the runner's replay receive path.
      for (const [n, kind] of BAD.entries()) {
        const i = fresh(n + 1, badInput(c, kind));
        expect((yield* w.append(i))._tag).toBe("placed");
      }

      const kept = yield* w.rows();
      expect(kept).toHaveLength(BAD.length);
      unchanged(before, (yield* runner.open("watcher-2")).view);
      unchanged(kept, yield* w.rows());
      // Watchers only see the read position move past the mail: a patch with no change to the view.
      expect(Arr.flatMap(patches(w), (u) => (u.type === "patch" ? u.patch : []))).toEqual([]);
      expect(w.calls).toEqual([]);
      expect(w.dead()).toEqual([]);
      expect(spy.calls).toBe(0);
      // A good letter after them still folds: the bad ones neither stop nor move the inbox.
      yield* w.append(incoming(BAD.length + 1, c.body));
      expect((yield* runner.open("watcher-3")).view).toEqual({ body: c.body, version: 1 });
      expect(yield* w.rows()).toHaveLength(BAD.length + 1);
      expect(w.dead()).toEqual([]);
    }),
  opts,
);
