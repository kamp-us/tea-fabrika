// The laws of trees and patch ids (S11, S11b, S20, S21 and S17).
// One group of the shared laws of Repository: `GROUPS` in SharedLaws.test-support.ts names it, so `RepositoryTest.suite`
// runs it on every adapter, and MemoryRepository.patch-ids.test.ts runs it on the memory one.
import { expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";

import {
  changedFiles,
  comparedBytes,
  diffModel,
  editCarrier,
  LIMIT_CLASSES,
  limitCarrier,
  cutShallow,
  sameFiles,
  textureArb,
  TREE_CARRIER_CLASSES,
  TREE_ID,
  treeCarrier,
  type EditCarrier,
  type History,
  type Shape,
} from "./History.test-support.ts";
import { idAt, seedEach, treeAt } from "./Laws.test-support.ts";
import { expectFailure, settings } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import type { Seeded } from "./RepositoryTest.test-support.ts";
import {
  everyShape,
  DEFAULT,
  refused,
  answered,
  diffResult,
  expectedOutcome,
  everyEditClass,
  type Laws,
} from "./SharedChecks.test-support.ts";

/** The patch id of each case of an edit carrier, in case order: the id, or undefined for no change. */
const patchIds = (
  seeded: Seeded,
  carrier: EditCarrier,
): Effect.Effect<ReadonlyArray<string | undefined>> =>
  Effect.forEach(
    carrier.cases,
    (each) =>
      Effect.map(
        answered(
          seeded.repository.patchId(idAt(seeded.ids, each.from), idAt(seeded.ids, each.to)),
          each.label,
        ),
        (id) => (id === undefined ? undefined : Option.getOrUndefined(id)),
      ),
    { concurrency: 1 },
  );

/** S11, S11b, S20, S21 and S17: trees and patch ids. */
export const patchIdLaws: Laws = (subject, run) => {
  // Plant: mix a commit's parents into its tree's id; leave the mode out of a tree's bytes; give every commit the
  // empty tree.
  it.effect.prop(
    "S11 same files, same tree: two commits have one tree id exactly when their paths, modes and bytes are equal",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const made = treeCarrier(texture);
        expect(made.classes, "the generator reaches every tree class").toEqual(
          TREE_CARRIER_CLASSES,
        );
        let same = 0;
        let apart = 0;

        const histories: ReadonlyArray<Shape> = [
          ...everyShape(texture),
          { label: "tree carrier", history: made.history },
        ];

        yield* seedEach(subject, histories, DEFAULT, (seeded, shape) =>
          Effect.sync(() => {
            const nodes = shape.history.nodes;

            nodes.forEach((node, i) => {
              if (node.files.length === 0) {
                expect(
                  treeAt(seeded.trees, i),
                  `${shape.label}: commit ${i} has no files, so git's empty tree`,
                ).toBe(TREE_ID);
              }

              nodes.slice(i + 1).forEach((other, k) => {
                const j = i + 1 + k;
                const equal = sameFiles(node.files, other.files);

                if (equal) {
                  same += 1;
                } else {
                  apart += 1;
                }

                expect(
                  treeAt(seeded.trees, i) === treeAt(seeded.trees, j),
                  `${shape.label}: commits ${i} and ${j} ${equal ? "hold the same files" : "differ in their files"}`,
                ).toBe(equal);
              });
            });

            if (shape.label === "tree carrier") {
              const first = treeAt(seeded.trees, 0);
              const place = (label: string): number => made.classes.indexOf(label);

              expect(
                treeAt(seeded.trees, place("the same files on another parent")),
                "the same files, another parent",
              ).toBe(first);

              for (const label of [
                "one byte differs",
                "one path differs",
                "one folder level differs",
                "one mode differs",
              ]) {
                expect(
                  treeAt(seeded.trees, place(label)),
                  `${label}: a tree one change apart`,
                ).not.toBe(first);
              }
            }
          }),
        );

        expect(same, "the generator reaches commits with equal files").toBeGreaterThan(0);
        expect(apart, "the generator reaches commits with different files").toBeGreaterThan(0);
      }),
    run,
  );

  // Plant: hash each line's number, (l) red; hash the base's mode where it does not change, (l) red; hash a text file's blob
  // ids, (l) red; read a NUL at byte 8001 as a binary file, (c) red.
  it.effect.prop(
    "S11b the same edit gives the same id: one edit on bases that differ in another file, the line next to it, the file's mode or where in the file it sits",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = everyEditClass(editCarrier(texture));

        yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(carrier.history, DEFAULT);
            const ids = yield* patchIds(seeded, carrier);
            let equal = 0;

            for (const group of carrier.same) {
              expect(group.length, "a group is an edit on more than one base").toBeGreaterThan(1);
              const [lead, ...rest] = group;

              for (const next of rest) {
                const place = `${carrier.cases[next]?.label} and ${carrier.cases[lead ?? 0]?.label}`;
                expect(carrier.cases[next]?.key, `${place}: the model names them alike`).toBe(
                  carrier.cases[lead ?? 0]?.key,
                );
                expect(ids[lead ?? 0], `${place}: the edit has an id`).toBeDefined();
                expect(ids[next], `${place}: one edit, one id`).toBe(ids[lead ?? 0]);
              }
            }

            for (const [i, a] of carrier.cases.entries()) {
              for (const [j, b] of carrier.cases.entries()) {
                if (i < j && a.key !== undefined && a.key === b.key) {
                  equal += 1;
                  expect(
                    ids[i],
                    `${a.label} and ${b.label}: the model names them alike, so they have one id`,
                  ).toBe(ids[j]);
                }
              }
            }

            expect(equal, "the generator reaches changes the model names alike").toBeGreaterThan(3);
          }),
        );
      }),
    run,
  );

  // Plant: strip whitespace before hashing, (m) red; drop each line's end, (m) red; hash a binary file by its path alone,
  // (n) red; leave modes out, (n) red; hash a new or deleted file by its path alone, (a) red; fold punctuation or non-ASCII
  // characters of a path together, (k) red; hash a file's first change block only, (g) red; read a NUL at byte 8000 as text or a
  // file as binary only when both sides have a NUL, (c) red.
  it.effect.prop(
    "S20 a different edit gives a different id: one line changed (its text, a trailing space, its line end), the mode, the path, the line, a binary byte, the other way round",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = everyEditClass(editCarrier(texture));

        yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(carrier.history, DEFAULT);
            const ids = yield* patchIds(seeded, carrier);
            const drawn = ids[carrier.drawn];
            let apart = 0;

            expect(drawn, "the drawn edit has an id").toBeDefined();

            for (const variant of carrier.variants) {
              const place = carrier.cases[variant]?.label;
              expect(
                carrier.cases[variant]?.key,
                `${place}: the model names it apart from the drawn edit`,
              ).not.toBe(carrier.cases[carrier.drawn]?.key);
              expect(ids[variant], `${place}: an id apart from the drawn edit's`).not.toBe(drawn);
              expect(ids[variant], `${place}: it has an id`).toBeDefined();
            }

            for (const [i, a] of carrier.cases.entries()) {
              for (const [j, b] of carrier.cases.entries()) {
                if (i < j && a.key !== undefined && b.key !== undefined && a.key !== b.key) {
                  apart += 1;
                  expect(
                    ids[i],
                    `${a.label} and ${b.label}: the model names them apart, so their ids differ`,
                  ).not.toBe(ids[j]);
                }
              }
            }

            expect(apart, "the generator reaches changes the model names apart").toBeGreaterThan(
              100,
            );
          }),
        );
      }),
    run,
  );

  // Plant: answer an id for no change, (f) red; answer none for a mode-only change, (b) red; answer none for an empty new file,
  // (f) red; fail on bytes that are not UTF-8, (e) red; read the history, so a shallow repository fails, red.
  it.effect.prop(
    "S21 none means no change: patchId of a commit with itself, or with another commit of the same files, is none; a mode-only change, an empty new file and a latin-1 file each have an id, in a shallow repository too",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = everyEditClass(editCarrier(texture));
        const cut = cutShallow(carrier.history);
        expect(
          cut,
          "the carrier is a line of commits, so a commit has a parent to hide",
        ).toBeDefined();

        const check = (history: History, label: string) =>
          Effect.scoped(
            Effect.gen(function* () {
              const seeded = yield* subject.seed(history, DEFAULT);
              const ids = yield* patchIds(seeded, carrier);

              for (const [i, each] of carrier.cases.entries()) {
                expect(
                  ids[i] === undefined,
                  `${label}: ${each.label} has ${each.key === undefined ? "no" : "an"} id`,
                ).toBe(each.key === undefined);
              }

              for (const wanted of ["a mode-only change", "an empty file added", "latin-1 lines"]) {
                const at = carrier.cases.findIndex((each) => each.label === wanted);
                expect(at, `${wanted} is drawn`).toBeGreaterThanOrEqual(0);
                expect(ids[at], `${label}: ${wanted} has an id`).toBeDefined();
              }

              for (const [k, id] of seeded.ids.entries()) {
                expect(
                  Option.isNone(yield* seeded.repository.patchId(id, id)),
                  `${label}: commit ${k} with itself`,
                ).toBe(true);
              }

              return ids;
            }),
          );

        const whole = yield* check(carrier.history, "whole");
        const shallow = yield* check(cut ?? carrier.history, "shallow");
        expect(shallow, "a shallow repository gives the ids a whole one gives").toEqual(whole);
      }),
    run,
  );

  // Plant: delete the files check, (h) red; delete the size check, (h) red; count `>=` for `>` on either limit: red; check the
  // size before the files: red; count the files that do not change: red; count only one side's bytes: red; the same plants in `diff`.
  it.effect.prop(
    "S17 limits never cut: at exactly limits.files files and limits.diff bytes patchId and diff answer, one more fails with TooMany or DiffTooLarge, over both is TooMany",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = limitCarrier(texture);
        const files = changedFiles(carrier.before, carrier.after);
        const bytes = comparedBytes(carrier.before, carrier.after);
        expect(files, "files to cut").toBeGreaterThan(1);
        expect(bytes, "bytes to cut").toBeGreaterThan(1);
        const reached = new Set<string>();

        const ask = <A, E>(
          limits: { readonly files: number; readonly diff: number },
          call: (seeded: Seeded) => Effect.Effect<A, E>,
        ): Effect.Effect<A, E> =>
          Effect.scoped(Effect.flatMap(subject.seed(carrier.history, settings(limits)), call));

        const patch = (seeded: Seeded) =>
          seeded.repository.patchId(idAt(seeded.ids, 0), idAt(seeded.ids, 1));

        // The diff of the same two commits: at exactly the limits it answers the model's files, or `NotUtf8` when the drawn
        // bytes are not text, and one more is the same refusal `patchId` gives.
        const diff = (seeded: Seeded) =>
          seeded.repository.diff(idAt(seeded.ids, 0), idAt(seeded.ids, 1));
        const model = expectedOutcome(diffModel(carrier.before, carrier.after));

        const outcome = (limits: { readonly files: number; readonly diff: number }) =>
          Effect.map(Effect.result(ask(limits, diff)), diffResult);

        expect(yield* outcome({ files, diff: bytes }), "diff at exactly both limits").toEqual(
          model,
        );
        expect(
          yield* outcome({ files: files + 5, diff: bytes + 50 }),
          "diff with room to spare",
        ).toEqual(model);

        const diffMany = yield* refused(
          ask({ files: files - 1, diff: bytes }, diff),
          "diff, one file too many",
        );
        expectFailure(
          diffMany,
          Repository.TooMany,
          { limit: "files", most: files - 1 },
          "diff's files limit",
        );

        const diffLarge = yield* refused(
          ask({ files, diff: bytes - 1 }, diff),
          "diff, one byte too many",
        );
        expectFailure(diffLarge, Repository.DiffTooLarge, { most: bytes - 1 }, "diff's size limit");

        const diffBoth = yield* refused(
          ask({ files: files - 1, diff: bytes - 1 }, diff),
          "diff, over both limits",
        );
        expectFailure(
          diffBoth,
          Repository.TooMany,
          { limit: "files", most: files - 1 },
          "diff, over both is files",
        );

        const exact = yield* answered(ask({ files, diff: bytes }, patch), "at exactly both limits");
        reached.add("exactly the files limit");
        reached.add("exactly the diff limit");
        expect(
          exact !== undefined && Option.isSome(exact),
          "at exactly both limits it has an id",
        ).toBe(true);

        const roomy = yield* answered(
          ask({ files: files + 5, diff: bytes + 50 }, patch),
          "with room to spare",
        );
        expect(roomy, "limits that are not reached change nothing").toEqual(exact);

        const tooMany = yield* refused(
          ask({ files: files - 1, diff: bytes }, patch),
          "one file too many",
        );
        reached.add("one file more than the limit");
        expectFailure(
          tooMany,
          Repository.TooMany,
          { limit: "files", most: files - 1 },
          "the files limit",
        );

        const tooLarge = yield* refused(
          ask({ files, diff: bytes - 1 }, patch),
          "one byte too many",
        );
        reached.add("one byte more than the limit");
        expectFailure(tooLarge, Repository.DiffTooLarge, { most: bytes - 1 }, "the diff limit");

        const both = yield* refused(
          ask({ files: files - 1, diff: bytes - 1 }, patch),
          "over both limits",
        );
        reached.add("over both limits");
        expectFailure(
          both,
          Repository.TooMany,
          { limit: "files", most: files - 1 },
          "over both is the files limit",
        );

        expect([...reached].sort(), "the law reaches every limit class").toEqual(
          [...LIMIT_CLASSES].sort(),
        );
      }),
    run,
  );
};
