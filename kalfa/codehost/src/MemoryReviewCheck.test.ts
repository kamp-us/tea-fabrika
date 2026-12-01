import { expect, it } from "@effect/vitest";
import { Effect, Option, Result } from "effect";
import { changeId, failureWord, hostErrors, path, SEED, withMost } from "./CodeHost.test-support.ts";
import {
  lawsRun,
  REVIEW_CHECK_LAWS,
  reviewChecks,
  type ReviewCheckSeed,
  type ReviewCheckSubject,
} from "./CodeHostTest.ts";
import * as MemoryHost from "./MemoryHost.ts";
import { check, checksOf, plainChecks, plainReviews, reviewCheckScene, reviewsOf } from "./ReviewCheck.test-support.ts";

const holding = (seed: ReviewCheckSeed): MemoryHost.Host => {
  const changes = seed.changeRequests.reduce(
    (host, row) => Result.getOrThrow(MemoryHost.add(host, row)),
    MemoryHost.empty,
  );
  return seed.commits.reduce(
    (host, { repository, commit }) =>
      Result.getOrThrow(
        MemoryHost.hold(host, repository, commit, {
          files: new Map(),
          message: "seed",
          parents: [],
        }),
      ),
    changes,
  );
};

const subject: ReviewCheckSubject<MemoryHost.MemoryHost> = {
  host: (seed, settings) => MemoryHost.layer(holding(seed), settings),
  addReview: (id, row) => Effect.orDie(MemoryHost.update((host) => MemoryHost.addReview(host, id, row))),
  dismissReview: (id, index) => Effect.orDie(MemoryHost.update((host) => MemoryHost.dismissReview(host, id, index))),
  setCheck: (repository, commit, row) =>
    Effect.orDie(MemoryHost.update((host) => MemoryHost.setCheck(host, repository, commit, row))),
  fail: (name, error) =>
    Effect.orDie(
      MemoryHost.update((host) =>
        Result.succeed(
          Option.match(error, {
            onNone: () => MemoryHost.answer(host, name),
            onSome: (failure) => MemoryHost.fail(host, name, failure),
          }),
        ),
      ),
    ),
};

const runs = 100;
const suiteName = "memory review and check reads";
reviewChecks(suiteName, subject, { runs, timeout: 5000 });

it("scenario: the memory review and check suite ran every shared law", () => {
  expect(lawsRun(suiteName)).toEqual(REVIEW_CHECK_LAWS);
});

it.effect.prop(
  "memory controls refuse unheld targets and invalid positions without editing either layer",
  { world: reviewCheckScene },
  ({ world }) =>
    Effect.gen(function* () {
      const { id, beside, across, head, earlier, fork, repository, other, empty, seed, marker, request, approval } =
        world;
      const initial = holding(seed);
      const first = MemoryHost.layer(initial, withMost(10));
      const second = MemoryHost.layer(initial, withMost(10));
      const checkRow = check(marker, "Passed");
      const caseAlias = path(repository.toLowerCase());
      expect(caseAlias).not.toBe(repository);
      const missingChange = [
        changeId(caseAlias, id.number),
        changeId(empty, id.number),
        changeId(other, beside.number),
        world.unheldId,
      ];
      const missingCommits = [
        [caseAlias, head],
        [empty, head],
        [other, earlier],
        [repository, fork],
      ] as const;
      yield* Effect.gen(function* () {
        yield* subject.addReview(id, request);
        yield* subject.addReview(across, approval);
        yield* subject.setCheck(repository, head, checkRow);
        yield* subject.setCheck(repository, earlier, checkRow);
        yield* subject.setCheck(other, head, checkRow);
        yield* MemoryHost.update((host) => MemoryHost.point(host, repository, world.branch, Option.some(earlier)));
        const atBranch = check(marker, "Failed");
        yield* subject.setCheck(repository, earlier, atBranch);
        expect(plainChecks((yield* checksOf(repository, head)).checks)).toEqual(plainChecks([checkRow]));
        const before = yield* MemoryHost.get;
        const refuse = (step: Parameters<typeof MemoryHost.update>[0]) =>
          Effect.gen(function* () {
            const result = yield* Effect.result(MemoryHost.update(step));
            expect(Result.getFailure(result)).toMatchObject(
              Option.some(new MemoryHost.BadHost({ reason: "not held" })),
            );
            expect(yield* MemoryHost.get).toBe(before);
          });
        for (const wrong of missingChange) {
          const answer = yield* reviewsOf(wrong).pipe(
            Effect.match({ onFailure: failureWord, onSuccess: () => "returned reviews" }),
          );
          expect(answer).toBe("HostRefused missing");
          yield* refuse((host) => MemoryHost.addReview(host, wrong, approval));
          yield* refuse((host) => MemoryHost.dismissReview(host, wrong, 0));
        }
        for (const index of [-1, 0.5, 1, Number.NaN, Number.POSITIVE_INFINITY]) {
          yield* refuse((host) => MemoryHost.dismissReview(host, id, index));
        }
        yield* refuse((host) => MemoryHost.dismissReview(host, beside, 0));
        for (const [there, commit] of missingCommits) {
          const answer = yield* checksOf(there, commit).pipe(
            Effect.match({ onFailure: failureWord, onSuccess: () => "returned checks" }),
          );
          expect(answer).toBe("HostRefused missing");
          yield* refuse((host) => MemoryHost.setCheck(host, there, commit, atBranch));
        }
        expect(plainReviews((yield* reviewsOf(id)).reviews)).toEqual(plainReviews([request]));
        expect(plainReviews((yield* reviewsOf(across)).reviews)).toEqual(plainReviews([approval]));
        for (const [there, commit] of [
          [repository, head],
          [repository, earlier],
          [other, head],
        ] as const) {
          expect(plainChecks((yield* checksOf(there, commit)).checks)).toEqual(
            plainChecks([commit === earlier ? atBranch : checkRow]),
          );
        }
        yield* Effect.gen(function* () {
          expect((yield* reviewsOf(id)).reviews).toEqual([]);
          expect((yield* checksOf(repository, head)).checks).toEqual([]);
        }).pipe(Effect.provide(second));
        for (const error of hostErrors) {
          yield* subject.fail("reviews", Option.some(error));
          yield* subject.fail("checks", Option.some(error));
          expect(yield* Effect.flip(reviewsOf(world.unheldId))).toBe(error);
          expect(yield* Effect.flip(checksOf(repository, fork))).toBe(error);
        }
      }).pipe(Effect.provide(first));
    }),
  { arbitrary: { runs, seed: SEED } },
);
