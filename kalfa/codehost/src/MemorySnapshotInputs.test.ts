import { expect, it } from "@effect/vitest";
import { Arbitrary, Deferred, Effect, Fiber, Match, Option, Result, Stream } from "effect";
import { TestClock } from "effect/testing";

import { changeId, SEED, withMost } from "./CodeHost.test-support.ts";
import { HostRefused, TooMany } from "./Errors.ts";
import { ChangeRequest, Check, Read } from "./index.ts";
import * as MemoryHost from "./MemoryHost.ts";
import { holdReviewCheckSeed } from "./MemoryReviewCheck.test-support.ts";
import { check, plainChecks, plainReviews, reviewCheckScene } from "./ReviewCheck.test-support.ts";

const options = { arbitrary: { runs: 100, seed: SEED } };
const update = (step: Parameters<typeof MemoryHost.update>[0]) =>
  Effect.orDie(MemoryHost.update(step));
const pullRead = <A>(read: Read.Read<A>) =>
  Stream.toPull(MemoryHost.watch(read).pipe(Stream.rechunk(1)));
const first = <A>(read: Read.Read<A>) => Stream.runHead(MemoryHost.watch(read));
const checkRows = (sets: ReadonlyArray<Check.CheckSet>) =>
  sets.map(({ checks }) => plainChecks(checks));

it.effect.prop(
  "MS1 checks follow the observed newest commit without carrying other targets",
  { world: reviewCheckScene },
  ({ world }) =>
    Effect.gen(function* () {
      const { id, seed, repository, other, earlier, head, marker } = world;
      const original = seed.changeRequests[0];
      if (original === undefined) return yield* Effect.die("the scene holds no first request");
      const atA = new ChangeRequest.Draft({ ...original, _tag: "Draft", newest: earlier });
      const atB = new ChangeRequest.Draft({ ...atA, newest: head });
      const point = (newest: typeof head) =>
        update((host) => MemoryHost.point(host, repository, atA.source.name, Option.some(newest)));
      const passed = check(`${marker}:build`, "Passed");
      const oldOnly = check(`${marker}:old`, "None");
      const pending = check(passed.name, "Pending");
      const lint = check(`${marker}:lint`, "Passed");
      yield* point(earlier);
      yield* update((host) => MemoryHost.change(host, atA));
      yield* update((host) => MemoryHost.setCheck(host, repository, earlier, passed));
      yield* update((host) => MemoryHost.setCheck(host, repository, earlier, oldOnly));
      yield* update((host) =>
        MemoryHost.setCheck(host, other, head, check(`${marker}:decoy`, "Failed")),
      );

      const request = yield* pullRead(Read.Read.changeRequest(id));
      expect(yield* request).toEqual([Option.some(atA)]);
      const before = yield* pullRead(Read.Read.checks(repository, atA.newest));
      expect(checkRows(yield* before)).toEqual([plainChecks([passed, oldOnly])]);
      yield* point(head);
      yield* update((host) => MemoryHost.change(host, atB));
      const observed = yield* request;
      expect(observed).toEqual([Option.some(atB)]);
      const moved = Option.getOrThrow(observed[0] ?? Option.none());
      const after = yield* pullRead(Read.Read.checks(moved.id.repository, moved.newest));
      expect(checkRows(yield* after), "first check answer at B").toEqual([[]]);

      yield* update((host) =>
        MemoryHost.setCheck(host, repository, earlier, check(passed.name, "Failed")),
      );
      yield* update((host) => MemoryHost.setCheck(host, repository, head, pending));
      expect(checkRows(yield* after), "next answer after the A-only write and B sentinel").toEqual([
        plainChecks([pending]),
      ]);
      yield* update((host) => MemoryHost.setCheck(host, repository, head, lint));
      expect(checkRows(yield* after)).toEqual([plainChecks([pending, lint])]);
    }).pipe(
      Effect.scoped,
      Effect.provide(MemoryHost.layer(holdReviewCheckSeed(world.seed), withMost(10))),
    ),
  options,
);

it.effect.prop(
  "MS2 same-id watches preserve draft state, target and ordered reviews",
  { world: reviewCheckScene },
  ({ world }) =>
    Effect.gen(function* () {
      const { id, across, branch, seed, request, approval, equalCommit, forkReview } = world;
      const original = seed.changeRequests[0];
      if (original === undefined) return yield* Effect.die("the scene holds no first request");
      const draft = new ChangeRequest.Draft({ ...original, _tag: "Draft", target: branch });
      const open = new ChangeRequest.Open({ ...draft, _tag: "Open" });
      const retargeted = new ChangeRequest.Open({ ...open, target: original.target });
      const reviews = [approval, request, equalCommit];
      yield* update((host) => MemoryHost.change(host, draft));
      for (const row of reviews) yield* update((host) => MemoryHost.addReview(host, id, row));
      yield* update((host) => MemoryHost.addReview(host, across, forkReview));

      const pull = yield* pullRead(Read.Read.changeRequest(id));
      for (const expected of [draft, open, retargeted]) {
        if (expected !== draft) yield* update((host) => MemoryHost.change(host, expected));
        const [answer] = yield* pull;
        const held = Option.getOrThrow(answer ?? Option.none());
        const state = Match.valueTags(held, {
          Draft: () => "Draft",
          Open: () => "Open",
          Closed: () => "Closed",
          Merged: () => "Merged",
        });
        expect(state).toBe(expected._tag);
        expect(held.target).toBe(expected.target);
        expect(held.id).toEqual(id);
        expect(held.newest).toBe(original.newest);
      }
      const observed = yield* first(Read.Read.reviews(id));
      expect(Option.map(observed, ({ reviews }) => plainReviews(reviews))).toEqual(
        Option.some(plainReviews(reviews)),
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(MemoryHost.layer(holdReviewCheckSeed(world.seed), withMost(10))),
    ),
  options,
);

it.effect.prop(
  "MS3 missing inputs, held empty inputs and read refusals stay distinct",
  { world: reviewCheckScene },
  ({ world }) =>
    Effect.gen(function* () {
      const { id, across, empty, repository, head, fork } = world;
      const missing = changeId(empty, id.number);
      const ask = Read.Read.changeRequest(missing);
      const refusal = new HostRefused({ reason: "denied" });
      expect(
        Option.map(
          Option.flatten(yield* first(Read.Read.changeRequest(across))),
          (request) => request.id,
        ),
      ).toEqual(Option.some(across));
      expect(yield* first(ask)).toEqual(Option.some(Option.none()));
      expect(Option.map(yield* first(Read.Read.reviews(id)), (list) => list.reviews)).toEqual(
        Option.some([]),
      );
      expect(
        Option.map(yield* first(Read.Read.checks(repository, head)), (set) => set.checks),
      ).toEqual(Option.some([]));
      const refused = Result.fail(new HostRefused({ reason: "missing" }));
      expect(yield* Effect.result(first(Read.Read.reviews(missing)))).toEqual(refused);
      expect(yield* Effect.result(first(Read.Read.checks(repository, fork)))).toEqual(refused);
      yield* update((host) => Result.succeed(MemoryHost.fail(host, ask.name, refusal)));
      expect(Option.getOrUndefined(Result.getFailure(yield* Effect.result(first(ask))))).toBe(
        refusal,
      );
    }).pipe(Effect.provide(MemoryHost.layer(holdReviewCheckSeed(world.seed), withMost(10)))),
  options,
);

it.effect.prop(
  "MS4 checks keep every latest exact name and refuse overflow",
  { world: reviewCheckScene },
  ({ world }) =>
    Effect.gen(function* () {
      const { id, marker } = world;
      const held = Option.getOrThrow(Option.flatten(yield* first(Read.Read.changeRequest(id))));
      const { newest } = held;
      const pending = check(`${marker}:build`, "Pending");
      const failed = check(`${marker}:Build`, "Failed");
      const none = check(`${marker}:lint`, "None");
      const passed = check(pending.name, "Passed");
      const pull = yield* pullRead(Read.Read.checks(id.repository, newest));
      expect(checkRows(yield* pull)).toEqual([[]]);
      for (const { row, expected } of [
        { row: pending, expected: [pending] },
        { row: failed, expected: [failed, pending] },
        { row: none, expected: [failed, pending, none] },
        { row: passed, expected: [failed, passed, none] },
      ]) {
        yield* update((host) => MemoryHost.setCheck(host, id.repository, newest, row));
        expect(checkRows(yield* pull)).toEqual([plainChecks(expected)]);
      }
      yield* update((host) =>
        MemoryHost.setCheck(host, id.repository, newest, check(`${marker}:extra`, "Passed")),
      );
      expect(yield* Effect.result(pull)).toEqual(Result.fail(new TooMany({ most: 3 })));
    }).pipe(
      Effect.scoped,
      Effect.provide(MemoryHost.layer(holdReviewCheckSeed(world.seed), withMost(3))),
    ),
  options,
);

it.effect("MS5 scenario: the same check watch stays live beyond Delivery's default wait", () =>
  Effect.gen(function* () {
    const [world] = yield* Arbitrary.sampleEffect(reviewCheckScene, { count: 1, seed: SEED });
    if (world === undefined) return yield* Effect.die("the scene was not drawn");
    yield* Effect.gen(function* () {
      const { repository, head, marker } = world;
      const pull = yield* pullRead(Read.Read.checks(repository, head));
      expect(checkRows(yield* pull)).toEqual([[]]);
      const ended = yield* Deferred.make<void>();
      const waiting = yield* pull.pipe(
        Effect.ensuring(Deferred.succeed(ended, undefined)),
        Effect.forkScoped({ startImmediately: true }),
      );
      expect(yield* Deferred.isDone(ended), "second pull is still open").toBe(false);
      yield* TestClock.adjust("11 seconds"); // ADR 0082 gives Delivery 10 seconds, not the watch.
      expect(yield* Deferred.isDone(ended), "second pull is still open after caller wait").toBe(
        false,
      );
      const pending = check(`${marker}:build`, "Pending");
      yield* update((host) => MemoryHost.setCheck(host, repository, head, pending));
      expect(checkRows(yield* Fiber.join(waiting))).toEqual([plainChecks([pending])]);
    }).pipe(
      Effect.scoped,
      Effect.provide(MemoryHost.layer(holdReviewCheckSeed(world.seed), withMost(10))),
    );
  }),
);
