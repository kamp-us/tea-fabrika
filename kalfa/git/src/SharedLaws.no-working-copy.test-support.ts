// The laws of no working copy (S10): every call leaves the store as it was, with no working copy.
// One group of the shared laws of Repository: `GROUPS` in SharedLaws.test-support.ts names it, so `RepositoryTest.suite`
// runs it on every adapter, and MemoryRepository.no-working-copy.test.ts runs it on the memory one.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import type * as CommitId from "./CommitId.ts";
import {
  missingId,
  textureArb,
  TREE_ID,
  refQueries,
  type History,
} from "./History.test-support.ts";
import {
  commitIdFrom,
  flatAt,
  idAt,
  readRefsBack,
  refNameFrom,
  seedEach,
  toSignature,
  treeAt,
} from "./Laws.test-support.ts";
import * as Repository from "./Repository.ts";
import {
  everyShape,
  DEFAULT,
  pathFrom,
  treeIdFrom,
  writeCall,
  type Laws,
} from "./SharedChecks.test-support.ts";

/** A path of the history's files, drawn by `k`, or one no history holds. */
const readPath = (history: History, k: number): string => {
  const paths = history.nodes.flatMap((node) => node.files.map((each) => each.path));

  return paths.length === 0 ? "x" : (paths[k % paths.length] ?? "x");
};

/** S10: no working copy. */
export const noWorkingCopy: Laws = (subject, run) => {
  // Plant: add a `head` key to the service; let `readRefs` pack refs, so the object count changes; let `writeCommit`
  // point `refs/heads/main` at the commit it wrote; leave `diff` or `rangePatchId` out of the service, or let `rangePatchId` be a
  // call an adapter writes, so it is in `Raw` too. Ticket 1936, slice 1: leave `rebase` out of the service: red; let `rebase` point
  // `refs/heads/main` at its tip: red. Ticket 1937: leave `squash` out of the service: red; let `squash` point `refs/heads/main` at its
  // commit: red. Ticket 1935, slice 1: leave `readFile` out of the service, or
  // let `readText` be a call an adapter writes, so it is in `Raw` too; let a read write an object, so the fingerprint moves: red.
  // Ticket 1938, slice 1: leave `fetch` out of the service: red on the keys. `fetch` is in the keys but in neither list of calls, since it adds objects.
  it.effect.prop(
    "S10 no working copy: the service has the eleven read calls and the six write calls, no list of reads changes the store, and no list of writes, edits, merges, rebases or squashes moves a ref",
    { texture: textureArb },
    ({ texture }) =>
      seedEach(subject, everyShape(texture), DEFAULT, (seeded, shape) =>
        Effect.gen(function* () {
          expect(Object.keys(seeded.repository).sort(), `${shape.label}: the keys`).toEqual([
            "diff",
            "editTree",
            "fetch",
            "isAncestor",
            "mergeBases",
            "mergeTrees",
            "moveRef",
            "patchId",
            "rangePatchId",
            "readCommit",
            "readFile",
            "readFiles",
            "readRefs",
            "readText",
            "rebase",
            "squash",
            "walk",
            "writeCommit",
          ]);
          const before = yield* seeded.fingerprint;
          const n = shape.history.nodes.length;

          const pick = (k: number): CommitId.CommitId =>
            n === 0
              ? commitIdFrom(missingId(texture, k, []))
              : idAt(seeded.ids, (texture.nums[k] ?? 0) % n);

          // Each of the eleven reads is asked twice, on drawn commits, and the writes, edits and merges six times each: git runs a command for
          // each, and this law runs over every shape.
          for (let k = 0; k < 22; k++) {
            const x = pick(k);
            const y = pick(k + 24);

            const calls: ReadonlyArray<Effect.Effect<unknown, unknown>> = [
              seeded.repository.readCommit(x),
              seeded.repository.readRefs(
                refNameFrom(
                  refQueries(shape.history)[k % refQueries(shape.history).length] ??
                    "refs/heads/main",
                ),
              ),
              seeded.repository.walk({ include: [x], exclude: [y] }),
              seeded.repository.mergeBases(x, y),
              seeded.repository.isAncestor(x, y),
              seeded.repository.patchId(x, y),
              seeded.repository.diff(x, y),
              seeded.repository.rangePatchId({ upstream: x, commit: y }),
              seeded.repository.readFile(x, pathFrom(readPath(shape.history, k))),
              seeded.repository.readText(y, pathFrom(readPath(shape.history, k + 1))),
              seeded.repository.readFiles(
                x,
                [k, k + 1].map((i) => pathFrom(readPath(shape.history, i))),
              ),
            ];

            yield* Effect.exit(calls[k % calls.length] ?? Effect.void);
          }

          expect(yield* seeded.fingerprint, `${shape.label}: the store is as it was`).toEqual(
            before,
          );

          // Writes, some of them refused: a commit is made, and no ref is moved by it.
          const lacking = treeIdFrom(missingId(texture, 5, []));

          for (let k = 0; k < 6; k++) {
            yield* Effect.exit(
              writeCall(seeded.repository, {
                tree:
                  k % 4 === 3
                    ? lacking
                    : n === 0
                      ? treeIdFrom(TREE_ID)
                      : treeAt(seeded.trees, k % n),
                parents: n === 0 ? [] : [pick(k + 12)],
                author: flatAt(texture, k),
                message: `write ${k}\n`,
              }),
            );
          }

          yield* readRefsBack(seeded, shape.history, `${shape.label}: after writes`);

          // Edits, some of them refused: trees are made, and no ref is moved by them.
          for (let k = 0; k < 6; k++) {
            const edit: Repository.Edit = new Map([
              [pathFrom(readPath(shape.history, k)), Uint8Array.of(k, 0xf0)],
              [pathFrom(`edit${k}/new`), Uint8Array.of(0xf1, k)],
            ]);

            yield* Effect.exit(seeded.repository.editTree(pick(k + 30), edit));
          }

          yield* readRefsBack(seeded, shape.history, `${shape.label}: after edits`);

          // Merges, most of them between commits that do not merge well: a merge writes objects and moves no ref.
          for (let k = 0; k < 6; k++) {
            const [x, y, z] = [pick(k + 3), pick(k + 15), pick(k + 27)];
            yield* Effect.exit(seeded.repository.mergeTrees({ mergeBase: x, ours: y, theirs: z }));
          }

          yield* readRefsBack(seeded, shape.history, `${shape.label}: after merges`);

          // Rebases, most of them of commits that share no history or hold merge commits: a rebase writes objects and moves no ref.
          for (let k = 0; k < 6; k++) {
            const [x, y, z] = [pick(k + 5), pick(k + 17), pick(k + 29)];
            yield* Effect.exit(seeded.repository.rebase({ upstream: x, commit: y, onto: z }));
          }

          yield* readRefsBack(seeded, shape.history, `${shape.label}: after rebases`);

          // Squashes, most of them of commits that share no history or hold merge commits: a squash writes objects and moves no ref.
          for (let k = 0; k < 6; k++) {
            const [x, y, z] = [pick(k + 7), pick(k + 19), pick(k + 31)];

            yield* Effect.exit(
              seeded.repository.squash({
                upstream: x,
                commit: y,
                onto: z,
                author: toSignature(flatAt(texture, k)),
                message: `squash ${k}\n`,
              }),
            );
          }

          // And one that can answer: from the first commit to the last, onto the first.
          if (n > 0) {
            yield* Effect.exit(
              seeded.repository.squash({
                upstream: idAt(seeded.ids, 0),
                commit: idAt(seeded.ids, n - 1),
                onto: idAt(seeded.ids, 0),
                author: toSignature(flatAt(texture, 7)),
                message: "squash\n",
              }),
            );
          }

          yield* readRefsBack(seeded, shape.history, `${shape.label}: after squashes`);
        }),
      ),
    run,
  );
};
