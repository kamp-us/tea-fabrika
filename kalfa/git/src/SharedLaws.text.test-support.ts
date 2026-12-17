// The laws of text, the caller's bytes, and neighbor names (S29, S30 and S36).
// One group of the shared laws of Repository: `GROUPS` in SharedLaws.test-support.ts names it, so `RepositoryTest.suite`
// runs it on every adapter, and MemoryRepository.text.test.ts runs it on the memory one.
import { expect, it } from "@effect/vitest";
import { Effect, Option, Result } from "effect";

import {
  NAME_CLASSES,
  nameCarrier,
  readCarrier,
  textModel,
  textureArb,
  treeEditCarrier,
} from "./History.test-support.ts";
import { editFrom, idAt } from "./Laws.test-support.ts";
import {
  DEFAULT,
  pathFrom,
  readAll,
  everyReadClass,
  editWant,
  expectEdit,
  everyTreeEditClass,
  answerTree,
  readEdited,
  type Laws,
} from "./SharedChecks.test-support.ts";

/** S29, S30 and S36: text, the caller's bytes, and neighbor names. */
export const text: Laws = (subject, run) => {
  // Plant: decode with replacement, (g) red; drop a leading BOM, (g) red; read none as an empty text: red.
  it.effect.prop(
    "S29 text: readText is readFile decoded as UTF-8 exactly, a BOM, a CR and a NUL kept; bytes that are not UTF-8 fail NotUtf8 naming the path; none stays none",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = everyReadClass(readCarrier(texture), ["(g)"]);

        yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(carrier.history, DEFAULT);
            yield* readAll(seeded, carrier, "text", DEFAULT.limits.blob, { raw: false });
          }),
        );

        const failing = carrier.cases.filter(
          (each) => each.expected.kind === "file" && textModel(each.expected.bytes) === undefined,
        );

        expect(failing.length, "the generator reaches bytes that are not UTF-8").toBeGreaterThan(1);
        expect(
          carrier.cases.some(
            (each) =>
              each.expected.kind === "file" &&
              (textModel(each.expected.bytes) ?? "").startsWith("\uFEFF"),
          ),
          "the generator reaches a BOM",
        ).toBe(true);
      }),
    run,
  );

  // Plant: answer the store's own array, (j) red.
  it.effect.prop(
    "S30 the caller's bytes: changing the bytes an answer gave changes nothing read later, and each answer is its own array",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = readCarrier(texture);
        let changed = 0;

        yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(carrier.history, DEFAULT);

            const files = carrier.cases.filter(
              (each) => each.expected.kind === "file" && each.expected.bytes.length > 0,
            );

            for (const each of files) {
              const commit = idAt(seeded.ids, each.commit);
              const first = yield* seeded.repository.readFile(commit, pathFrom(each.path));

              if (Option.isSome(first)) {
                changed += 1;
                first.value.fill(((first.value[0] ?? 0) ^ 0x5a) & 0xff);
                const again = yield* seeded.repository.readFile(commit, pathFrom(each.path));
                const want = each.expected.kind === "file" ? each.expected.bytes : undefined;
                expect(Option.getOrUndefined(again), `${each.label}: read again`).toEqual(want);
                expect(
                  Option.getOrUndefined(again),
                  `${each.label}: not the array given before`,
                ).not.toBe(first.value);
              }
            }
          }),
        );

        expect(changed, "the generator reaches files with bytes").toBeGreaterThan(20);

        // Slice 2: the bytes given to `editTree` are the caller's: changing them after the call changes nothing read later.
        const edits = everyTreeEditClass(treeEditCarrier(texture));
        let given = 0;

        yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(edits.history, DEFAULT);

            for (const [k, each] of edits.cases.entries()) {
              const model = editWant(edits, each, DEFAULT.limits.blob);

              if (each.intent !== "tree" || model.kind !== "files" || given >= 6) {
                continue;
              }

              const passed = editFrom(each.changes, k % 2 === 1);
              const result = yield* Effect.result(
                seeded.repository.editTree(idAt(seeded.ids, each.base), passed),
              );
              expectEdit(each.label, result, model, answerTree(seeded, each));

              for (const change of passed.values()) {
                if (change !== "absent") {
                  given += 1;
                  change.fill(((change[0] ?? 0) ^ 0x5a) & 0xff);
                }
              }

              if (Result.isSuccess(result)) {
                yield* readEdited(
                  seeded,
                  result.success,
                  model.files,
                  each.changes.map(([path]) => path),
                  `${each.label}, after the caller changed its bytes`,
                );
              }
            }
          }),
        );

        expect(given, "the generator reaches new contents").toBeGreaterThan(5);
      }),
    run,
  );

  // Plant: match a listed name by its start, its end or its length only, (b) red; take the first listed name that shares the asked
  // name's first bytes. On `/process` the match is the bytes of the listed name against the asked name's: compare one byte less,
  // skip the length check, accept any byte, or stop at the first equal byte.
  it.effect.prop(
    "S36 the asked name among its neighbors: with siblings that start with it, end with it, are its start, or differ from it in one character or in other characters of the same byte length, each file reads as its own bytes, in the top folder and in a folder below",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = nameCarrier(texture);
        expect(carrier.classes, "the generator reaches every name class").toEqual(NAME_CLASSES);
        expect(carrier.cases.length, "the generator reaches many names").toBeGreaterThan(40);

        yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(carrier.history, DEFAULT);
            yield* readAll(seeded, carrier, "names", DEFAULT.limits.blob, { text: false });
          }),
        );
      }),
    run,
  );
};
