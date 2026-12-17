// The laws of reading back (S1 to S4): read back, unknown ids, refs and walk.
// One group of the shared laws of Repository: `GROUPS` in SharedLaws.test-support.ts names it, so `RepositoryTest.suite`
// runs it on every adapter, and MemoryRepository.reads.test.ts runs it on the memory one.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import {
  CARRIER_CLASSES,
  carrier,
  lineOrder,
  missingId,
  parentsFirst,
  RANGE_CLASSES,
  drawRanges,
  textureArb,
  TREE_CARRIER_CLASSES,
  TREE_ID,
  treeCarrier,
  walkModel,
  type Shape,
} from "./History.test-support.ts";
import {
  commitIdFrom,
  encodeCommit,
  idAt,
  readRefsBack,
  refNameFrom,
  seedEach,
} from "./Laws.test-support.ts";
import {
  nonEmpty,
  everyShape,
  DEFAULT,
  readBack,
  isMissing,
  failure,
  type Laws,
} from "./SharedChecks.test-support.ts";

const sorted = (numbers: ReadonlyArray<number>): ReadonlyArray<number> =>
  [...numbers].sort((a, b) => a - b);

/** S1 to S4: read back, unknown ids, refs and walk. */
export const reads: Laws = (subject, run) => {
  // Plant: each of G4's plants (trim the message, store the offset as a number, refuse an empty name or a
  // space at either end of a name) turns this red too; and in `/process`, take the name up to the last
  // space before `<`: a name with a trailing space comes back short. Trees: `commit` leaves `tree` out of the
  // value it returns, so it reads back as the empty tree; in the parser, read the tree from the second header line.
  it.effect.prop(
    "S1 read back: readCommit gives its tree, parents in order, author, committer and message byte for byte",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const made = carrier(texture);
        expect(made.classes, "the generator reaches every message and signature class").toEqual(
          CARRIER_CLASSES,
        );
        const trees = treeCarrier(texture);
        expect(trees.classes, "the generator reaches every tree class").toEqual(
          TREE_CARRIER_CLASSES,
        );

        const histories: ReadonlyArray<Shape> = [
          ...everyShape(texture),
          { label: "carrier", history: made.history },
          { label: "tree carrier", history: trees.history },
        ];

        yield* seedEach(subject, histories, DEFAULT, (seeded, shape) =>
          readBack(seeded, shape.history, shape.label),
        );
      }),
    run,
  );

  // Plant: answer `false` or `[]` for an unknown id in `isAncestor`; drop unknown excludes in `walk`; in `/process`'s
  // `known`, accept an object of any type, so a seeded commit's own tree id is read as a commit.
  it.effect.prop(
    "S2 unknown and wrong-type ids fail with NoSuchCommit naming one of them, never [] or false",
    { texture: textureArb },
    ({ texture }) =>
      seedEach(subject, everyShape(texture), DEFAULT, (seeded, shape) =>
        Effect.gen(function* () {
          const taken = seeded.ids;
          const first = commitIdFrom(missingId(texture, 0, taken));
          const second = commitIdFrom(missingId(texture, 1, [...taken, first]));
          const tree = commitIdFrom(TREE_ID);
          const known = seeded.ids[0] ?? second;
          // A real tree with files, which the repository holds as an object, and which is no commit.
          const real = seeded.trees.find((id) => id !== TREE_ID);

          if (shape.history.nodes.length > 0) {
            expect(real, `${shape.label}: a seeded history has a tree with files`).toBeDefined();
          }

          const missing = [
            first,
            second,
            tree,
            ...(real === undefined ? [] : [commitIdFrom(real)]),
          ];
          const repo = seeded.repository;
          const gone = seeded.ids.length === 0 ? missing : undefined;

          for (const absent of missing) {
            const calls: ReadonlyArray<Effect.Effect<unknown, unknown>> = [
              repo.readCommit(absent),
              repo.walk({ include: [absent], exclude: [] }),
              repo.walk({ include: [known], exclude: [absent] }),
              repo.mergeBases(absent, known),
              repo.mergeBases(known, absent),
              repo.isAncestor(absent, known),
              repo.isAncestor(known, absent),
            ];

            for (const [k, call] of calls.entries()) {
              const error = yield* failure(call);
              expect(
                isMissing(error),
                `${shape.label}: call ${k} on ${absent} fails with NoSuchCommit`,
              ).toBe(true);

              if (isMissing(error)) {
                expect(
                  gone ?? [absent],
                  `${shape.label}: call ${k} names an id it was asked for`,
                ).toContain(error.id);
              }
            }
          }
        }),
      ),
    run,
  );

  // Plant: sort with JavaScript's `<` (U+E000 to U+FFFF against the astral class); match by text
  // prefix, so `refs/heads/main-2` comes in under `refs/heads/main`.
  it.effect.prop(
    "S3 refs: readRefs answers the ref and every ref below it, sorted by UTF-8 bytes",
    { texture: textureArb },
    ({ texture }) =>
      seedEach(subject, everyShape(texture), DEFAULT, (seeded, shape) =>
        Effect.gen(function* () {
          yield* readRefsBack(seeded, shape.history, shape.label);

          if (shape.history.nodes.length > 0) {
            const heads = yield* seeded.repository.readRefs(refNameFrom("refs/heads"));
            const names: ReadonlyArray<string> = heads.map((ref) => ref.name);

            const positions = [
              "refs/heads/z-\u8BBE",
              "refs/heads/z-\uFF5A",
              "refs/heads/z-\u{1F600}",
            ].map((n) => names.indexOf(n));

            expect(positions, `${shape.label}: the three trap refs are there`).not.toContain(-1);
            expect(
              positions,
              `${shape.label}: byte order puts U+8BBE, then U+FF5A, then U+1F600`,
            ).toEqual([...positions].sort((x, y) => x - y));
            const main = yield* seeded.repository.readRefs(refNameFrom("refs/heads/main"));
            expect(
              main.map((ref) => ref.name),
              `${shape.label}: a ref that only shares text is not below it`,
            ).toEqual(["refs/heads/main"]);
          }
        }),
      ),
    run,
  );

  // Plant: answer newest first; leave out the include commits themselves; stop at the first merge.
  it.effect.prop(
    "S4 walk: the set is what include reaches and exclude does not, parents first, each entry is readCommit's",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const reached = new Set<string>();
        yield* seedEach(
          subject,
          everyShape(texture).filter((s) => s.history.nodes.length > 0),
          DEFAULT,
          (seeded, shape) =>
            Effect.forEach(
              [0, 1],
              (k) =>
                Effect.forEach(
                  drawRanges(shape.history, texture, k),
                  (range) =>
                    Effect.gen(function* () {
                      reached.add(range.label);
                      const place = `${shape.label}, ${range.label}`;

                      const answer = yield* seeded.repository.walk({
                        include: nonEmpty(range.include.map((i) => idAt(seeded.ids, i))),
                        exclude: range.exclude.map((i) => idAt(seeded.ids, i)),
                      });

                      const got = answer.map((commit) => seeded.ids.indexOf(commit.id));
                      const model = walkModel(shape.history, range.include, range.exclude);
                      expect(sorted(got), `${place}: the set`).toEqual(model);
                      expect(
                        parentsFirst(shape.history, got),
                        `${place}: each commit comes after its parents`,
                      ).toBe(true);
                      const line = lineOrder(shape.history, model);

                      if (line !== undefined) {
                        expect(got, `${place}: a line of commits has one order`).toEqual(line);
                      }

                      if (range.label === "include equal to exclude") {
                        expect(answer, `${place}: nothing is left`).toEqual([]);
                      }

                      for (const commit of answer) {
                        const again = yield* seeded.repository.readCommit(commit.id);
                        expect(
                          encodeCommit(commit),
                          `${place}: ${commit.id} as readCommit gives it`,
                        ).toEqual(encodeCommit(again));
                      }
                    }),
                  { concurrency: 1 },
                ),
              { concurrency: 1 },
            ),
        );
        expect([...reached].sort(), "the generator reaches every range class").toEqual(
          [...RANGE_CLASSES].sort(),
        );
      }),
    run,
  );
};
