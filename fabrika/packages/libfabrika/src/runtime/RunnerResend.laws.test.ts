// Ticket 2753, fabrika/: a resent letter reads its inbox as few times as its answer needs. Real runner,
// mailbox, checkpoint and in-memory SQLite, as P34 in RunnerRecovery.laws.test.ts. The ledger is
// the real one inside a Recorder, so a law reads the list of inbox reads (`after` values), never SQL
// text or wall time. The world is in RunnerWorld.test-support.ts.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import * as Arr from "effect/Array";

import {
  delivery,
  EARLIER,
  letterId,
  other,
  OWNER,
  PID,
  world,
} from "./RunnerWorld.test-support.ts";

const Body = Schema.String.check(Schema.isMaxLength(64));

/** Generator (c): 1 to 12 seeded letters, and which one is resent. */
const Seeded = {
  bodies: Arbitrary.schema(Schema.Array(Body).check(Schema.isMinLength(1), Schema.isMaxLength(12))),
  pick: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))),
};

/** Seeds every body as the owner's letter and opens the runner with all of them accepted. */
const seeded = Effect.fnUntraced(function* (bodies: ReadonlyArray<string>) {
  const w = yield* world();
  const letters = Arr.map(bodies, (body, i) => delivery(letterId(i + 1), i + 1, body, OWNER));
  const placed = [];

  for (const d of letters) {
    placed.push(yield* w.seed(d));
  }

  const runner = yield* w.open(placed);
  // The catch-up reads past the newest folded letter.
  const last = Math.max(...Arr.map(placed, (p) => p.rev));

  return { w, letters, placed, runner, last };
});

const choose = <A>(items: ReadonlyArray<A>, pick: number): A => {
  const item = items[pick % items.length];

  if (item === undefined) {
    throw new Error("a pick chose from an empty list");
  }

  return item;
};

const options = {
  arbitrary: { seed: 119120, runs: runsFor({ fast: 10, full: 60 }), concurrency: 1 },
  timeout: 120_000,
};

it.effect.prop(
  "L3: an accepted letter resent unchanged answers its first placing and reads its inbox twice: at rev - 1, then the catch-up",
  Seeded,
  ({ bodies, pick }) =>
    Effect.gen(function* () {
      const { w, letters, placed, runner, last } = yield* seeded(bodies);
      const k = pick % letters.length;
      const letter = choose(letters, k);
      const first = choose(placed, k);

      const { answer, reads, steps } = yield* w.reads(runner.msg(letter));

      expect(answer).toEqual({ _tag: "accepted", rev: first.rev, pos: first.pos });
      expect(reads).toEqual([first.rev - 1, last]);
      expect(steps).toBe(0);
    }),
  options,
);

it.effect.prop(
  "L4: a resend with another body is refused id_reused, steps nothing, and reads its inbox once",
  { ...Seeded, body: Arbitrary.schema(Body) },
  ({ bodies, pick, body }) =>
    Effect.gen(function* () {
      const { w, letters, placed, runner } = yield* seeded(bodies);
      const k = pick % letters.length;
      const letter = choose(letters, k);
      const first = choose(placed, k);
      const changed = body === letter.envelope.input.body ? `${body}!` : body;

      const { answer, reads, steps } = yield* w.reads(
        runner.msg(delivery(letter.id, k + 1, changed, letter.envelope.by)),
      );

      expect(answer).toEqual({ _tag: "refused", reason: "id_reused" });
      expect(reads).toEqual([first.rev - 1]);
      expect(steps).toBe(0);
    }),
  options,
);

it.effect.prop(
  "L5: a resend with another writer is refused id_reused, steps nothing, and reads its inbox twice",
  { ...Seeded, change: Arbitrary.schema(Schema.Literals(["by", "for"])) },
  ({ bodies, pick, change }) =>
    Effect.gen(function* () {
      const { w, letters, placed, runner, last } = yield* seeded(bodies);
      const k = pick % letters.length;
      const letter = choose(letters, k);
      const first = choose(placed, k);

      const { answer, reads, steps } = yield* w.reads(
        runner.msg(delivery(letter.id, k + 1, letter.envelope.input.body, other(change))),
      );

      expect(answer).toEqual({ _tag: "refused", reason: "id_reused" });
      expect(reads).toEqual([first.rev - 1, last]);
      expect(steps).toBe(0);
    }),
  options,
);

it.effect.prop(
  "L6: a placing whose first read finds nothing still answers that placing, and reads rev - 1 again: 3 reads",
  {
    bodies: Seeded.bodies,
    past: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 }))),
    body: Arbitrary.schema(Body),
  },
  ({ bodies, past, body }) =>
    Effect.gen(function* () {
      const w = yield* world();
      const letters = Arr.map(bodies, (b, i) => delivery(letterId(i + 1), i + 1, b, OWNER));
      const placed = [];

      for (const d of letters) {
        placed.push(yield* w.seed(d));
      }

      const last = Math.max(...Arr.map(placed, (p) => p.rev));
      // A placing past the inbox's end: a read at rev - 1 finds no letter.
      const ghost = { id: "letter_ghost", rev: last + past, pos: placed.length + past };
      const runner = yield* w.open([...placed, ghost]);

      const { answer, reads, steps } = yield* w.reads(
        runner.msg(delivery(ghost.id, 99, body, OWNER)),
      );

      expect(answer).toEqual({ _tag: "accepted", rev: ghost.rev, pos: ghost.pos });
      expect(reads).toEqual([ghost.rev - 1, last, ghost.rev - 1]);
      expect(steps).toBe(0);
    }),
  options,
);

it.effect.prop(
  "L7: a placing whose first read finds another letter answers that placing, with no id_reused, in 2 reads",
  {
    bodies: Arbitrary.schema(
      Schema.Array(Body).check(Schema.isMinLength(2), Schema.isMaxLength(12)),
    ),
    a: Seeded.pick,
    b: Seeded.pick,
    change: Arbitrary.schema(Schema.Literals(["by", "for"])),
  },
  ({ bodies, a, b, change }) =>
    Effect.gen(function* () {
      const w = yield* world();
      const ia = a % bodies.length;
      // B is any other letter, written by another writer.
      const ib = (ia + 1 + (b % (bodies.length - 1))) % bodies.length;
      const letters = Arr.map(bodies, (body, i) =>
        delivery(letterId(i + 1), i + 1, body, i === ib ? other(change) : OWNER),
      );
      const placed = [];

      for (const d of letters) {
        placed.push(yield* w.seed(d));
      }

      const last = Math.max(...Arr.map(placed, (p) => p.rev));
      const atB = choose(placed, ib);
      // A's placing names B's rev, which the runner itself never writes.
      const runner = yield* w.open(
        Arr.map(placed, (p, i) => (i === ia ? { ...atB, id: p.id } : p)),
      );

      const { answer, reads, steps } = yield* w.reads(runner.msg(choose(letters, ia)));

      expect(answer).toEqual({ _tag: "accepted", rev: atB.rev, pos: atB.pos });
      expect(reads).toEqual([atB.rev - 1, last]);
      expect(steps).toBe(0);
    }),
  options,
);

it.effect.prop(
  "L11: a letter an earlier life placed at another rev is read again at this life's own placing, and answers that placing",
  // Generator (j): seeded letters; an earlier life's placing for a new letter at one of their revs;
  // the letter then arrives after the open, so this life places it at a later rev.
  { ...Seeded, body: Arbitrary.schema(Body) },
  ({ bodies, pick, body }) =>
    Effect.gen(function* () {
      expect(EARLIER).not.toBe(PID);
      const { w, placed, runner, last } = yield* seeded(bodies);
      const atX = choose(placed, pick);
      const letter = delivery("letter_late", 99, body, OWNER);
      yield* w.earlier({ id: letter.id, rev: atX.rev, pos: atX.pos });
      const atY = yield* w.seed(letter);

      const { answer, reads, steps } = yield* w.reads(runner.msg(letter));

      // msg checks the earlier life's placing at X; the catch-up folds the letter and this life places
      // it at Y, so accept's placing differs and its letter is read again there.
      expect(answer).toEqual({ _tag: "accepted", rev: atY.rev, pos: atY.pos });
      expect(reads).toEqual([atX.rev - 1, last, atY.rev - 1]);
      expect(steps).toBe(0);
    }),
  options,
);
