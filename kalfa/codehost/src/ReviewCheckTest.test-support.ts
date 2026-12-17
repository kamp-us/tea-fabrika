import { describe, expect, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import { Effect, type Layer, Option } from "effect";

import { hostErrors, SEED, withMost } from "./CodeHost.test-support.ts";
import type { SuiteOptions } from "./CodeHostTest.test-support.ts";
import {
  type ChangeRequest,
  type Check,
  type CodeHost,
  type Errors,
  type RepositoryPath,
  type Review,
  type Settings,
} from "./index.ts";
import {
  check,
  checksOf,
  plainChecks,
  plainReviews,
  reviewCheckScene,
  reviewsOf,
} from "./ReviewCheck.test-support.ts";

export interface ReviewCheckSeed {
  readonly changeRequests: ReadonlyArray<ChangeRequest.ChangeRequest>;
  readonly commits: ReadonlyArray<{
    readonly repository: RepositoryPath.RepositoryPath;
    readonly commit: CommitId;
  }>;
}

export interface ReviewCheckSubject<R> {
  readonly host: (
    seed: ReviewCheckSeed,
    settings: Settings.Values,
  ) => Layer.Layer<CodeHost.CodeHost | R>;
  readonly addReview: (
    id: ChangeRequest.ChangeRequestId,
    review: Review.Review,
  ) => Effect.Effect<void, never, R>;
  readonly dismissReview: (
    id: ChangeRequest.ChangeRequestId,
    index: number,
  ) => Effect.Effect<void, never, R>;
  readonly setCheck: (
    repository: RepositoryPath.RepositoryPath,
    commit: CommitId,
    check: Check.Check,
  ) => Effect.Effect<void, never, R>;
  readonly fail: (
    name: "reviews" | "checks",
    error: Option.Option<Errors.ReadError>,
  ) => Effect.Effect<void, never, R>;
}

export const REVIEW_CHECK_LAWS = ["RC1", "RC2", "RC3", "RC4", "RC5", "RC6"] as const;

export const reviewCheckSuite = <R>(
  name: string,
  subject: ReviewCheckSubject<R>,
  options: SuiteOptions,
  done: (id: string) => Effect.Effect<void>,
): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };
  const draws = { world: reviewCheckScene };

  describe(`${name}: review and check laws`, () => {
    it.effect.prop(
      "RC1 reviews retain ordered answers on exactly the requested change",
      draws,
      ({ world }) =>
        Effect.gen(function* () {
          const { id, across, beside, seed, request, approval, replaced, forkReview, head } = world;
          expect(across.number).toBe(id.number);
          expect(across.repository).not.toBe(id.repository);
          expect(beside.number).not.toBe(id.number);
          expect(beside.repository).toBe(id.repository);
          expect(
            seed.changeRequests.find(
              (each) => each.id.number === id.number && each.id.repository === id.repository,
            )?.newest,
          ).toBe(head);
          expect(request.commit).not.toBe(head);
          expect(
            seed.commits.some(
              (each) => each.repository === id.repository && each.commit === forkReview.commit,
            ),
          ).toBe(false);
          expect(
            seed.commits.some(
              (each) => each.repository === across.repository && each.commit === forkReview.commit,
            ),
          ).toBe(true);
          expect((yield* reviewsOf(id)).reviews).toEqual([]);
          yield* subject.addReview(across, approval);
          yield* subject.addReview(beside, replaced);
          const ordered = [approval, request, replaced, forkReview];
          for (const row of ordered) yield* subject.addReview(id, row);
          expect(plainReviews((yield* reviewsOf(id)).reviews)).toEqual(plainReviews(ordered));
          expect(plainReviews((yield* reviewsOf(across)).reviews)).toEqual(
            plainReviews([approval]),
          );
          expect(plainReviews((yield* reviewsOf(beside)).reviews)).toEqual(
            plainReviews([replaced]),
          );
          yield* done("RC1");
        }).pipe(Effect.provide(subject.host(world.seed, withMost(10)))),
      run,
    );

    it.effect.prop(
      "RC2 newest surviving answer is per numeric reviewer in numeric order",
      draws,
      ({ world }) =>
        Effect.gen(function* () {
          const { id, request, approval, replaced, equalCommit } = world;
          const newest = reviewsOf(id).pipe(
            Effect.map((list) => plainReviews(list.newestPerReviewer())),
          );
          expect(request.reviewer.name).toBe(approval.reviewer.name);
          expect(request.reviewer.id).toBeLessThan(approval.reviewer.id);
          expect(String(request.reviewer.id) > String(approval.reviewer.id)).toBe(true);
          expect(request.reviewer.id).toBe(replaced.reviewer.id);
          expect(request.reviewer.name).not.toBe(replaced.reviewer.name);
          expect(request.commit > approval.commit).toBe(true);
          expect(replaced.commit).toBe(equalCommit.commit);
          expect(yield* newest).toEqual([]);
          yield* subject.addReview(id, approval);
          expect(yield* newest).toEqual(plainReviews([approval]));
          yield* subject.addReview(id, request);
          expect(yield* newest).toEqual(plainReviews([request, approval]));
          yield* subject.addReview(id, replaced);
          expect(yield* newest).toEqual(plainReviews([replaced, approval]));
          yield* subject.addReview(id, equalCommit);
          expect(yield* newest).toEqual(plainReviews([equalCommit, approval]));
          yield* subject.dismissReview(id, 3);
          expect(yield* newest).toEqual(plainReviews([replaced, approval]));
          yield* subject.dismissReview(id, 2);
          expect(yield* newest).toEqual(plainReviews([request, approval]));
          yield* subject.addReview(id, replaced);
          yield* subject.dismissReview(id, 1);
          expect(yield* newest).toEqual(plainReviews([replaced, approval]));
          yield* subject.dismissReview(id, 1);
          expect(yield* newest).toEqual(plainReviews([approval]));
          yield* subject.dismissReview(id, 0);
          expect(yield* newest).toEqual([]);
          yield* subject.addReview(id, request);
          yield* subject.addReview(id, approval);
          expect(yield* newest).toEqual(plainReviews([request, approval]));
          yield* done("RC2");
        }).pipe(Effect.provide(subject.host(world.seed, withMost(10)))),
      run,
    );

    it.effect.prop(
      "RC3 a check replaces only its exact name on the requested repository commit",
      draws,
      ({ world }) =>
        Effect.gen(function* () {
          const { repository, other, head, earlier, marker } = world;
          const read = checksOf(repository, head).pipe(
            Effect.map((set) => plainChecks(set.checks)),
          );
          const neighbor = check(`z ${marker}`, "Failed");
          const across = check(`A ${marker}`, "Failed");
          const beside = check(`A ${marker}`, "Pending");
          expect(yield* read).toEqual([]);
          yield* subject.setCheck(other, head, across);
          yield* subject.setCheck(repository, earlier, beside);
          expect(yield* read).toEqual([]);
          yield* subject.setCheck(repository, head, neighbor);
          for (const state of ["Passed", "Pending", "None", "Failed", "Passed", "None"] as const) {
            const current = check(across.name, state);
            yield* subject.setCheck(repository, head, current);
            expect(yield* read).toEqual(plainChecks([current, neighbor]));
          }
          expect(plainChecks((yield* checksOf(other, head)).checks)).toEqual(plainChecks([across]));
          expect(plainChecks((yield* checksOf(repository, earlier)).checks)).toEqual(
            plainChecks([beside]),
          );
          yield* done("RC3");
        }).pipe(Effect.provide(subject.host(world.seed, withMost(2)))),
      run,
    );

    it.effect.prop(
      "RC4 tally partitions only the asked names, keeping exact spelling, order and repeats",
      draws,
      ({ world }) =>
        Effect.gen(function* () {
          const { repository, head, marker } = world;
          const passed = check(`A ${marker}!`, "Passed");
          const failed = check(passed.name.toLowerCase(), "Failed");
          const pending = check(` ${passed.name}`, "Pending");
          const none = check(`${passed.name} `, "None");
          const anotherPass = check(`Z:${marker}`, "Passed");
          const unasked = check(`unasked ${marker}`, "Passed");
          const missing = check(`missing ${marker}`, "None").name;
          const stored = [passed, failed, pending, none, anotherPass, unasked];
          expect(new Set(stored.map((row) => row.state)).size).toBe(4);
          expect(new Set(stored.map((row) => row.name)).size).toBe(6);
          expect(pending.name.trim()).toBe(passed.name);
          expect(none.name.trim()).toBe(passed.name);
          expect(failed.name).not.toBe(passed.name);
          for (const row of stored) yield* subject.setCheck(repository, head, row);
          const set = yield* checksOf(repository, head);
          expect(set.tally([])).toEqual({
            passed: [],
            failed: [],
            pending: [],
            none: [],
            missing: [],
          });
          expect(
            set.tally([
              anotherPass.name,
              failed.name,
              passed.name,
              none.name,
              missing,
              pending.name,
              anotherPass.name,
              missing,
            ]),
          ).toEqual({
            passed: [anotherPass.name, passed.name, anotherPass.name],
            failed: [failed.name],
            pending: [pending.name],
            none: [none.name],
            missing: [missing, missing],
          });
          yield* done("RC4");
        }).pipe(Effect.provide(subject.host(world.seed, withMost(10)))),
      run,
    );

    it.effect.prop(
      "RC5 below and at the limit answer; above it fails both reads",
      draws,
      ({ world }) =>
        Effect.gen(function* () {
          const { id, repository, head, marker, request, replaced } = world;
          const { most } = world;
          const readReviews = reviewsOf(id);
          const readChecks = checksOf(repository, head);
          const rows = [];
          for (let count = 0; count <= most; count += 1) {
            expect(plainReviews((yield* readReviews).reviews)).toEqual(plainReviews(rows));
            expect((yield* readChecks).checks).toHaveLength(count);
            if (count < most) {
              const row = count % 2 === 0 ? request : replaced;
              rows.push(row);
              yield* subject.addReview(id, row);
              yield* subject.setCheck(repository, head, check(`${marker}:${count}`, "Failed"));
              yield* subject.setCheck(repository, head, check(`${marker}:${count}`, "Passed"));
            }
          }
          yield* subject.addReview(id, request);
          yield* subject.setCheck(repository, head, check(`${marker}:${most}`, "Passed"));
          for (const name of ["reviews", "checks"] as const) {
            const error =
              name === "reviews" ? yield* Effect.flip(readReviews) : yield* Effect.flip(readChecks);
            expect(error).toMatchObject({ _tag: "TooMany", most });
          }
          yield* done("RC5");
        }).pipe(Effect.provide(subject.host(world.seed, withMost(world.most)))),
      run,
    );

    it.effect.prop(
      "RC6 faults affect only their read and clearing restores the answer",
      draws,
      ({ world }) =>
        Effect.gen(function* () {
          const { id, repository, head, marker, request } = world;
          const row = check(marker, "Pending");
          yield* subject.addReview(id, request);
          yield* subject.setCheck(repository, head, row);
          const assertReviews = reviewsOf(id).pipe(
            Effect.map((list) =>
              expect(plainReviews(list.reviews)).toEqual(plainReviews([request])),
            ),
          );
          const assertChecks = checksOf(repository, head).pipe(
            Effect.map((set) => expect(plainChecks(set.checks)).toEqual(plainChecks([row]))),
          );
          for (const error of hostErrors) {
            yield* subject.fail("reviews", Option.some(error));
            expect((yield* Effect.flip(reviewsOf(id)))._tag).toBe(error._tag);
            yield* assertChecks;
            yield* subject.fail("reviews", Option.none());
            yield* assertReviews;
            yield* subject.fail("checks", Option.some(error));
            expect((yield* Effect.flip(checksOf(repository, head)))._tag).toBe(error._tag);
            yield* assertReviews;
            yield* subject.fail("checks", Option.none());
            yield* assertChecks;
          }
          yield* done("RC6");
        }).pipe(Effect.provide(subject.host(world.seed, withMost(10)))),
      run,
    );
  });
};
