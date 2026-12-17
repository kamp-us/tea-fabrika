// The laws of editing a tree (S31 to S33).
// One group of the shared laws of Repository: `GROUPS` in SharedLaws.test-support.ts names it, so `RepositoryTest.suite`
// runs it on every adapter, and MemoryRepository.tree-edits.test.ts runs it on the memory one.
import { expect, it } from "@effect/vitest";
import { Effect, Result } from "effect";

import { missingId, textureArb, treeEditCarrier } from "./History.test-support.ts";
import { commitIdFrom, editFrom, treeAt } from "./Laws.test-support.ts";
import { settings } from "./Repository.test-support.ts";
import {
  DEFAULT,
  isMissing,
  refused,
  editWant,
  expectEdit,
  everyTreeEditClass,
  editing,
  answerTree,
  readEdited,
  type Laws,
} from "./SharedChecks.test-support.ts";

/** S31 to S33: edit a tree. */
export const treeEdits: Laws = (subject, run) => {
  // Plant: keep a folder left with no files, (k) red; drop the untouched files of a rewritten folder, (k) red; give a replaced file
  // mode 100644, (m) red; give a new file a sibling's mode, (m) red; match a changed name to a listed one by its start, (q) red.
  it.effect.prop(
    "S31 edit a tree: for every edit the classes and the draws make, editTree answers the tree id of the commit that holds the model's files, readFile at a commit on that tree gives each changed path its new bytes or none, and every other path is as before",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = everyTreeEditClass(treeEditCarrier(texture));
        let made = 0;
        let read = 0;

        yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(carrier.history, DEFAULT);

            for (const [k, each] of carrier.cases.entries()) {
              const model = editWant(carrier, each, DEFAULT.limits.blob);

              if (each.intent !== "tree") {
                continue;
              }

              made += 1;
              const result = yield* editing(seeded, each, k);
              expectEdit(each.label, result, model, answerTree(seeded, each));

              if (k % 3 === 0 && Result.isSuccess(result) && model.kind === "files") {
                read += 1;
                const changed = new Set(each.changes.map(([path]) => path));
                const other = model.files.find((file) => !changed.has(file.path));

                yield* readEdited(
                  seeded,
                  result.success,
                  model.files,
                  [...changed, ...(other === undefined ? [] : [other.path])],
                  each.label,
                );
              }
            }
          }),
        );

        expect(made, "the generator reaches many edits that change").toBeGreaterThan(20);
        expect(read, "the generator reads some of the trees back").toBeGreaterThan(5);
        expect(
          carrier.cases.filter(
            (each) => each.classes.includes("(k) a random edit") && each.intent === "tree",
          ).length,
          "the drawn edits make trees",
        ).toBeGreaterThan(2);
      }),
    run,
  );

  // Plant: refuse "absent" on a path that holds nothing, (l) red; give a file replaced with its own bytes mode 100644, (l) red;
  // answer a new empty tree for an empty edit, (l) red.
  it.effect.prop(
    "S32 no change gives back the same tree: an empty edit, a file replaced with its own bytes and absent on a path that holds nothing each answer the base's own tree, and the store is as it was",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = everyTreeEditClass(treeEditCarrier(texture));
        let still = 0;

        yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(carrier.history, DEFAULT);

            for (const [k, each] of carrier.cases.entries()) {
              if (each.intent !== "no change") {
                continue;
              }

              still += 1;
              const before = yield* seeded.fingerprint;
              const result = yield* editing(seeded, each, k);
              expectEdit(
                each.label,
                result,
                editWant(carrier, each, DEFAULT.limits.blob),
                treeAt(seeded.trees, each.base),
              );
              expect(yield* seeded.fingerprint, `${each.label}: the store is as it was`).toEqual(
                before,
              );
            }
          }),
        );

        expect(still, "the generator reaches edits that change nothing").toBeGreaterThan(8);
      }),
    run,
  );

  // Plant: delete the check on a removed link, (n) red; delete the path-in-the-way check, (n) red; refuse a file made a folder, (n)
  // red; check the way before NotAFile, (p) red; name the last path by bytes, (p) red; check the size after NoSuchCommit, (p) red.
  it.effect.prop(
    "S33 refused edits: each refusal class fails with the error and the paths the model names, in the check order the plan gives, and leaves the store as it was",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = everyTreeEditClass(treeEditCarrier(texture));
        let refusals = 0;

        yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(carrier.history, DEFAULT);

            for (const [k, each] of carrier.cases.entries()) {
              if (each.intent !== "not-a-file" && each.intent !== "in-the-way") {
                continue;
              }

              refusals += 1;
              const before = yield* seeded.fingerprint;
              const result = yield* editing(seeded, each, k);
              expectEdit(
                each.label,
                result,
                editWant(carrier, each, DEFAULT.limits.blob),
                undefined,
              );
              expect(yield* seeded.fingerprint, `${each.label}: the store is as it was`).toEqual(
                before,
              );
            }

            // An id the store lacks with a change at a folder is NoSuchCommit, as nothing can be said of that folder.
            const absent = commitIdFrom(missingId(texture, 2, seeded.ids));

            const folder = carrier.cases.find((each) =>
              each.classes.includes("(p) a change at a folder beside a new file in the way"),
            );

            expect(folder, "the generator reaches a change at a folder").toBeDefined();

            if (folder !== undefined) {
              const before = yield* seeded.fingerprint;

              const error = yield* refused(
                seeded.repository.editTree(absent, editFrom(folder.changes, false)),
                "an unknown base",
              );

              expect(
                isMissing(error),
                "an unknown base with a change at a folder: NoSuchCommit",
              ).toBe(true);
              expect(yield* seeded.fingerprint, "an unknown base: the store is as it was").toEqual(
                before,
              );
            }
          }),
        );

        expect(refusals, "the generator reaches many refusals").toBeGreaterThan(14);

        // Under a limit that makes the largest content too large, that is the first refusal, before the commit is looked up and before
        // any folder is: a change at a folder, and an unknown base.
        const tight = carrier.cases.find((each) => each.tight !== undefined);
        const limit = tight?.tight;

        if (tight === undefined || limit === undefined) {
          return yield* Effect.die("the generator reaches no case that is too large first");
        }

        yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(carrier.history, settings({ blob: limit }));
            const before = yield* seeded.fingerprint;
            const model = editWant(carrier, tight, limit);
            expectEdit(tight.label, yield* editing(seeded, tight, 0), model, undefined);

            const absent = commitIdFrom(missingId(texture, 3, seeded.ids));
            const unknown = yield* Effect.result(
              seeded.repository.editTree(absent, editFrom(tight.changes, false)),
            );
            expectEdit(`${tight.label}, an unknown base`, unknown, model, undefined);
            expect(yield* seeded.fingerprint, "a too large edit: the store is as it was").toEqual(
              before,
            );
          }),
        );
      }),
    run,
  );
};
