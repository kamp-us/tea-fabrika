// The laws of the history (S5 to S8): merge bases, ancestors, limits and shallow stores.
// One group of the shared laws of Repository: `GROUPS` in SharedLaws.test-support.ts names it, so `RepositoryTest.suite`
// runs it on every adapter, and MemoryRepository.history.test.ts runs it on the memory one.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import {
  basesModel,
  isAncestorModel,
  objectSize,
  PAIR_KINDS,
  drawPairs,
  refsModel,
  cutShallow,
  textureArb,
  CRISS,
} from "./History.test-support.ts";
import { idAt, isTooShort, readRefsBack, refNameFrom, seedEach } from "./Laws.test-support.ts";
import { expectFailure, settings } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import {
  nodeAt,
  nonEmpty,
  everyShape,
  DEFAULT,
  readBack,
  failure,
  type Laws,
} from "./SharedChecks.test-support.ts";

/** S5 to S8: merge bases, ancestors, limits and shallow stores. */
export const history: Laws = (subject, run) => {
  // Plant: answer every common ancestor, not only the best; keep only one of a criss-cross's two.
  it.effect.prop(
    "S5 merge bases: the best common ancestors sorted by id, the same both ways round",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const kinds = new Set<string>();
        yield* seedEach(subject, everyShape(texture), DEFAULT, (seeded, shape) =>
          Effect.forEach(
            [0, 1],
            (k) =>
              Effect.forEach(
                drawPairs(shape, texture, k),
                ({ kind, a, b }) =>
                  Effect.gen(function* () {
                    kinds.add(kind);
                    const place = `${shape.label}, ${kind} pair ${a} ${b}`;

                    const expected = basesModel(shape.history, a, b)
                      .map((i) => idAt(seeded.ids, i))
                      .sort();

                    const forward = yield* seeded.repository.mergeBases(
                      idAt(seeded.ids, a),
                      idAt(seeded.ids, b),
                    );
                    const backward = yield* seeded.repository.mergeBases(
                      idAt(seeded.ids, b),
                      idAt(seeded.ids, a),
                    );
                    expect(forward, `${place}: the model`).toEqual(expected);
                    expect(backward, `${place}: the other way round`).toEqual(expected);

                    if (kind === "unrelated") {
                      expect(forward, `${place}: no common history`).toEqual([]);
                    }

                    if (kind === "ancestor") {
                      expect(forward, `${place}: an ancestor is its own best base`).toEqual([
                        idAt(seeded.ids, a),
                      ]);
                    }

                    if (kind === "criss-cross") {
                      expect(forward, `${place}: both bases`).toEqual(
                        [CRISS.left, CRISS.right].map((i) => idAt(seeded.ids, i)).sort(),
                      );
                    }
                  }),
                { concurrency: 1 },
              ),
            { concurrency: 1 },
          ),
        );
        expect([...kinds].sort(), "the generator reaches every pair class").toEqual(
          [...PAIR_KINDS].sort(),
        );
      }),
    run,
  );

  // Plant: answer false for `x, x`.
  it.effect.prop(
    "S6 ancestors: isAncestor is the model's reachability, a commit is its own ancestor",
    { texture: textureArb },
    ({ texture }) =>
      seedEach(subject, everyShape(texture), DEFAULT, (seeded, shape) =>
        Effect.forEach(
          [0, 1],
          (k) =>
            Effect.forEach(
              drawPairs(shape, texture, k),
              ({ kind, a, b }) =>
                Effect.gen(function* () {
                  const place = `${shape.label}, ${kind} pair ${a} ${b}`;
                  const forward = yield* seeded.repository.isAncestor(
                    idAt(seeded.ids, a),
                    idAt(seeded.ids, b),
                  );
                  const backward = yield* seeded.repository.isAncestor(
                    idAt(seeded.ids, b),
                    idAt(seeded.ids, a),
                  );
                  expect(forward, `${place}: the model`).toBe(isAncestorModel(shape.history, a, b));
                  expect(backward, `${place}: the other way round`).toBe(
                    isAncestorModel(shape.history, b, a),
                  );

                  if (a !== b) {
                    expect(
                      forward && backward,
                      `${place}: two different commits are never each other's ancestor`,
                    ).toBe(false);
                  } else {
                    expect(forward, `${place}: a commit is its own ancestor`).toBe(true);
                  }

                  if (kind === "unrelated") {
                    expect(forward, `${place}: unrelated commits`).toBe(false);
                  }
                }),
              { concurrency: 1 },
            ),
          { concurrency: 1 },
        ),
      ),
    run,
  );

  // Plant: answer the first `commits` items; count `>=` for `>`, so the exact-size answer fails.
  it.effect.prop(
    "S7 limits never cut: at the answer's exact size it answers, at one less it fails with TooMany or TooLarge",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const all = everyShape(texture);
        const line = all.find((shape) => shape.label === "a line");
        const criss = all.find((shape) => shape.label === "a criss-cross");

        if (line === undefined || criss === undefined) {
          return yield* Effect.die("the generator made no line or criss-cross");
        }

        const history = line.history;
        const last = history.nodes.length - 1;
        const first = yield* Effect.scoped(
          Effect.map(subject.seed(history, DEFAULT), (seeded) => seeded.ids),
        );

        const objectBytes = (i: number): number =>
          objectSize(
            nodeAt(history, i),
            nodeAt(history, i).parents.map((p) => idAt(first, p)),
          );

        const biggest = Math.max(...history.nodes.map((_, i) => objectBytes(i)));
        const target = texture.nums[0] ?? 0;
        const one = target % history.nodes.length;
        const include = nonEmpty([idAt(first, last)]);

        // bytes: readCommit and walk
        for (const [limit, fails] of [
          [objectBytes(one), false],
          [objectBytes(one) - 1, true],
        ] as const) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const seeded = yield* subject.seed(history, settings({ bytes: limit }));
              const read = seeded.repository.readCommit(idAt(seeded.ids, one));

              if (fails) {
                expectFailure(
                  yield* failure(read),
                  Repository.TooLarge,
                  { id: idAt(seeded.ids, one), most: limit },
                  `readCommit at ${limit} bytes`,
                );
              } else {
                expect((yield* read).id, `readCommit at ${limit} bytes answers`).toBe(
                  idAt(seeded.ids, one),
                );
              }
            }),
          );
        }

        for (const [limit, fails] of [
          [biggest, false],
          [biggest - 1, true],
        ] as const) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const seeded = yield* subject.seed(history, settings({ bytes: limit }));
              const walk = seeded.repository.walk({ include, exclude: [] });

              if (fails) {
                expectFailure(
                  yield* failure(walk),
                  Repository.TooLarge,
                  { most: limit },
                  `walk at ${limit} bytes`,
                );
              } else {
                expect((yield* walk).length, `walk at ${limit} bytes answers`).toBe(
                  history.nodes.length,
                );
              }
            }),
          );
        }

        // commits: walk
        for (const [limit, fails] of [
          [history.nodes.length, false],
          [history.nodes.length - 1, true],
        ] as const) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const seeded = yield* subject.seed(history, settings({ commits: limit }));
              const walk = seeded.repository.walk({ include, exclude: [] });

              if (fails) {
                expectFailure(
                  yield* failure(walk),
                  Repository.TooMany,
                  { limit: "commits", most: limit },
                  `walk of ${history.nodes.length} at ${limit}`,
                );
              } else {
                expect((yield* walk).length, `walk at ${limit} answers`).toBe(history.nodes.length);
              }
            }),
          );
        }

        // commits: merge bases of a criss-cross, which has two
        for (const [limit, fails] of [
          [2, false],
          [1, true],
        ] as const) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const seeded = yield* subject.seed(criss.history, settings({ commits: limit }));

              const bases = seeded.repository.mergeBases(
                idAt(seeded.ids, CRISS.first),
                idAt(seeded.ids, CRISS.second),
              );

              if (fails) {
                expectFailure(
                  yield* failure(bases),
                  Repository.TooMany,
                  { limit: "commits", most: limit },
                  `merge bases at ${limit}`,
                );
              } else {
                expect((yield* bases).length, `merge bases at ${limit} answers`).toBe(2);
              }
            }),
          );
        }

        // refs: readRefs of everything under refs/heads
        const wanted = refsModel(history, "refs/heads").length;

        for (const [limit, fails] of [
          [wanted, false],
          [wanted - 1, true],
        ] as const) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const seeded = yield* subject.seed(history, settings({ refs: limit }));
              const refs = seeded.repository.readRefs(refNameFrom("refs/heads"));

              if (fails) {
                expectFailure(
                  yield* failure(refs),
                  Repository.TooMany,
                  { limit: "refs", most: limit },
                  `readRefs of ${wanted} at ${limit}`,
                );
              } else {
                expect((yield* refs).length, `readRefs at ${limit} answers`).toBe(wanted);
              }
            }),
          );
        }
      }),
    run,
  );

  // Plant: answer the walk from what is there; fail `readRefs` and `readCommit` too.
  it.effect.prop(
    "S8 shallow: walk, mergeBases and isAncestor fail with HistoryTooShort; readCommit and readRefs answer",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const cut = everyShape(texture).flatMap((shape) => {
          const history = cutShallow(shape.history);

          return history === undefined ? [] : [{ label: `${shape.label}, shallow`, history }];
        });

        expect(cut.length, "most shape classes have a commit with parents").toBeGreaterThan(5);
        yield* seedEach(subject, cut, DEFAULT, (seeded, shape) =>
          Effect.gen(function* () {
            const last = shape.history.nodes.length - 1;
            const tip = idAt(seeded.ids, last);
            const repo = seeded.repository;

            const calls: ReadonlyArray<Effect.Effect<unknown, unknown>> = [
              repo.walk({ include: [tip], exclude: [] }),
              repo.mergeBases(tip, idAt(seeded.ids, 0)),
              repo.isAncestor(idAt(seeded.ids, 0), tip),
            ];

            for (const call of calls) {
              expect(
                isTooShort(yield* failure(call)),
                `${shape.label}: a call that reads history`,
              ).toBe(true);
            }

            yield* readBack(seeded, shape.history, shape.label);
            yield* readRefsBack(seeded, shape.history, shape.label);
          }),
        );
      }),
    run,
  );
};
