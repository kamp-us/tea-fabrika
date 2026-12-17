// The laws of unknown ids and the range (S18 and S22).
// One group of the shared laws of Repository: `GROUPS` in SharedLaws.test-support.ts names it, so `RepositoryTest.suite`
// runs it on every adapter, and MemoryRepository.ranges.test.ts runs it on the memory one.
import { expect, it } from "@effect/vitest";
import { Effect, Option, Schema } from "effect";

import {
  basesModel,
  missingId,
  drawPairs,
  RANGE_PATCH_CLASSES,
  rangeCarrier,
  cutShallow,
  textureArb,
  TREE_ID,
} from "./History.test-support.ts";
import { commitIdFrom, idAt, isTooShort, seedEach } from "./Laws.test-support.ts";
import { settings } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import {
  everyShape,
  DEFAULT,
  isMissing,
  refused,
  answered,
  type Laws,
} from "./SharedChecks.test-support.ts";

const isUnclear = (error: unknown): error is Repository.UnclearBase =>
  Schema.is(Repository.UnclearBase)(error);

/** S18 and S22: unknown ids and the range. */
export const ranges: Laws = (subject, run) => {
  // Plant: answer none for an unknown `from`, (i) red; answer none for an unknown `to`, (i) red; check the limits before the
  // ids, red; answer `[]` from `diff` for an unknown id, (i) red; read a tree's id as a commit in `diff`, (i) red; answer none from
  // `rangePatchId` for an unknown upstream or tip, (i) red.
  it.effect.prop(
    "S18 unknown ids: an id the store lacks, or a tree's id, on either side fails patchId, diff and rangePatchId with NoSuchCommit naming it, never none or [], even when a limit would fail first",
    { texture: textureArb },
    ({ texture }) =>
      seedEach(subject, everyShape(texture), settings({ files: 1, diff: 1 }), (seeded, shape) =>
        Effect.gen(function* () {
          const taken = seeded.ids;
          const first = commitIdFrom(missingId(texture, 0, taken));
          const second = commitIdFrom(missingId(texture, 1, [...taken, first]));
          const tree = commitIdFrom(TREE_ID);
          const known = seeded.ids[0] ?? second;
          const real = seeded.trees.find((id) => id !== TREE_ID);
          const missing = [
            first,
            second,
            tree,
            ...(real === undefined ? [] : [commitIdFrom(real)]),
          ];
          const gone = seeded.ids.length === 0 ? missing : undefined;

          for (const absent of missing) {
            const calls: ReadonlyArray<readonly [string, Effect.Effect<unknown, unknown>]> = [
              ["from", seeded.repository.patchId(absent, known)],
              ["to", seeded.repository.patchId(known, absent)],
              ["from of a diff", seeded.repository.diff(absent, known)],
              ["to of a diff", seeded.repository.diff(known, absent)],
              ["upstream", seeded.repository.rangePatchId({ upstream: absent, commit: known })],
              ["tip", seeded.repository.rangePatchId({ upstream: known, commit: absent })],
            ];

            for (const [side, call] of calls) {
              const error = yield* refused(call, `${shape.label}: an unknown ${side}`);
              expect(
                isMissing(error),
                `${shape.label}: an unknown ${side} fails with NoSuchCommit`,
              ).toBe(true);

              if (isMissing(error)) {
                expect(
                  gone ?? [absent],
                  `${shape.label}: it names the id it was asked for on ${side}`,
                ).toContain(error.id);
              }
            }
          }
        }),
      ),
    run,
  );

  // Plant: use `upstream` itself as the base, (o) red; take the first of two merge bases, (p) red; answer none for no merge base,
  // (p) red; read the merge bases without the shallow check, (q) red; refuse a merge base equal to the commit, (r) red; refuse
  // a commit equal to the upstream, (r) red.
  it.effect.prop(
    "S22 the range: rangePatchId is the patch id from the one merge base to the tip, the same for a rebased, merged or squashed branch, none when the tip is its merge base, UnclearBase naming the bases when there is none or two, HistoryTooShort in a shallow repository",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const reached = new Set<string>();
        const carrier = rangeCarrier(texture);

        yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(carrier.history, DEFAULT);
            const ids: Array<string | undefined> = [];

            for (const each of carrier.cases) {
              for (const label of each.classes) {
                reached.add(label);
              }

              expect(
                basesModel(carrier.history, each.commit, each.upstream),
                `${each.label}: the model names one merge base`,
              ).toEqual([each.base]);

              const range = {
                upstream: idAt(seeded.ids, each.upstream),
                commit: idAt(seeded.ids, each.commit),
              };

              const answer = yield* answered(seeded.repository.rangePatchId(range), each.label);

              const direct = yield* answered(
                seeded.repository.patchId(idAt(seeded.ids, each.base), range.commit),
                `${each.label}, from its merge base`,
              );

              expect(answer, `${each.label}: the patch id from its merge base to the tip`).toEqual(
                direct,
              );

              expect(
                answer !== undefined && Option.isSome(answer),
                `${each.label}: it has ${each.key === undefined ? "no" : "an"} id`,
              ).toBe(each.key !== undefined);

              ids.push(answer === undefined ? undefined : Option.getOrUndefined(answer));
            }

            let alike = 0;

            for (const [i, a] of carrier.cases.entries()) {
              for (const [j, b] of carrier.cases.entries()) {
                if (i < j && a.key !== undefined && b.key !== undefined) {
                  alike += a.key === b.key ? 1 : 0;
                  expect(
                    ids[i] === ids[j],
                    `${a.label} and ${b.label}: one edit has one id and two edits have two`,
                  ).toBe(a.key === b.key);
                }
              }
            }

            expect(alike, "the generator reaches ranges that make one edit").toBeGreaterThan(4);
          }),
        );

        // Every shape of history, and the pairs of commits it draws: one merge base answers the patch id from it, any other count
        // is `UnclearBase` naming exactly the merge bases.
        yield* seedEach(subject, everyShape(texture), DEFAULT, (seeded, shape) =>
          Effect.forEach(
            [0, 1],
            (k) =>
              Effect.forEach(
                drawPairs(shape, texture, k),
                ({ kind, a, b }) =>
                  Effect.gen(function* () {
                    const place = `${shape.label}, ${kind} pair ${a} ${b}`;
                    const range = { upstream: idAt(seeded.ids, b), commit: idAt(seeded.ids, a) };
                    const bases = basesModel(shape.history, a, b).map((i) => idAt(seeded.ids, i));

                    if (bases.length === 1) {
                      const direct = yield* seeded.repository.patchId(
                        bases[0] ?? range.commit,
                        range.commit,
                      );

                      expect(
                        yield* seeded.repository.rangePatchId(range),
                        `${place}: the one merge base`,
                      ).toEqual(direct);

                      return;
                    }

                    const error = yield* refused(seeded.repository.rangePatchId(range), place);
                    expect(error, `${place}: ${bases.length} merge bases`).toBeInstanceOf(
                      Repository.UnclearBase,
                    );

                    if (isUnclear(error)) {
                      expect([...error.bases].sort(), `${place}: it names the merge bases`).toEqual(
                        [...bases].sort(),
                      );
                    }

                    reached.add(
                      bases.length === 0
                        ? "(p) no common history"
                        : "(p) a criss-cross with two merge bases",
                    );
                  }),
                { concurrency: 1 },
              ),
            { concurrency: 1 },
          ),
        );

        // A shallow repository cannot know its merge bases, so it fails and never guesses.
        const cut = everyShape(texture).flatMap((shape) => {
          const history = cutShallow(shape.history);

          return history === undefined ? [] : [{ label: `${shape.label}, shallow`, history }];
        });

        yield* seedEach(subject, cut, DEFAULT, (seeded, shape) =>
          Effect.gen(function* () {
            const tip = idAt(seeded.ids, shape.history.nodes.length - 1);

            const error = yield* refused(
              seeded.repository.rangePatchId({ upstream: idAt(seeded.ids, 0), commit: tip }),
              shape.label,
            );

            expect(isTooShort(error), `${shape.label}: a range that reads history`).toBe(true);
            reached.add("(q) a shallow repository");
          }),
        );

        expect([...reached].sort(), "the generator reaches every range class").toEqual(
          [...RANGE_PATCH_CLASSES].sort(),
        );
      }),
    run,
  );
};
