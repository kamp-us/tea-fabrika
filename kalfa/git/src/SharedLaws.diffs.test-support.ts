// The laws of the diff (S23, S24 and S19).
// One group of the shared laws of Repository: `GROUPS` in SharedLaws.test-support.ts names it, so `RepositoryTest.suite`
// runs it on every adapter, and MemoryRepository.diffs.test.ts runs it on the memory one.
import { expect, it } from "@effect/vitest";
import { Effect, Option, Predicate } from "effect";

import {
  comparedBytes,
  diffModel,
  editCarrier,
  textureArb,
  type DiffModel,
  type EditCase,
} from "./History.test-support.ts";
import { idAt } from "./Laws.test-support.ts";
import { expectFailure, settings } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import type { Seeded } from "./RepositoryTest.test-support.ts";
import {
  DEFAULT,
  refused,
  answered,
  encodeDiff,
  diffResult,
  expectedOutcome,
  everyEditClass,
  type Laws,
} from "./SharedChecks.test-support.ts";

/** The `diff` of one case of an edit carrier, which must be the model's answer exactly. */
const diffCase = (seeded: Seeded, each: EditCase): Effect.Effect<DiffModel> =>
  Effect.gen(function* () {
    const model = diffModel(each.before, each.after);
    const result = yield* Effect.result(
      seeded.repository.diff(idAt(seeded.ids, each.from), idAt(seeded.ids, each.to)),
    );
    expect(diffResult(result), `${each.label}: the diff is the model's`).toEqual(
      expectedOutcome(model),
    );

    return model;
  });

/** S23, S24 and S19: the diff. */
export const diffs: Laws = (subject, run) => {
  // Plant: report a type change as two files, (a) red; drop mode-only changes, (b) red; strip each line's end, (d) red; fail on
  // an empty new file, (f) red; join two change blocks into one, (g) red; sort paths with JavaScript's `<`, (k) red; number every
  // line from the top of its block, or a removed line in the new file, (g) red; give a changed file its old entry on both sides, red.
  it.effect.prop(
    "S23 the diff: for every edit the classes draw, diff is the model's answer exactly: the files in path byte order, each tag, entries, blob ids and lines with their own ends and where they sit, and [] for no change",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = everyEditClass(editCarrier(texture));
        const seen = new Set<string>();
        let empty = 0;
        let shifted = 0;
        let withoutEnd = 0;
        let crlf = 0;

        yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(carrier.history, DEFAULT);

            for (const each of carrier.cases) {
              const model = yield* diffCase(seeded, each);

              if (model.kind === "files") {
                for (const file of model.files) {
                  seen.add(file._tag);
                  seen.add(file.content._tag);

                  if (Predicate.isTagged(file.content, "Text")) {
                    const { lines } = file.content;
                    empty += lines.length === 0 ? 1 : 0;
                    withoutEnd += lines.some((line) => !line.text.endsWith("\n")) ? 1 : 0;
                    crlf += lines.some((line) => line.text.endsWith("\r\n")) ? 1 : 0;

                    // A line sits at its place in the old file when removed and in the new one when added: the two differ in a
                    // block below lines that were inserted or removed.
                    shifted += lines.some((line, i) => {
                      const next = lines[i + 1];

                      return (
                        Predicate.isTagged(line, "Removed") &&
                        next !== undefined &&
                        Predicate.isTagged(next, "Added") &&
                        next.at !== line.at
                      );
                    })
                      ? 1
                      : 0;
                  }
                }

                if (each.key === undefined) {
                  expect(model.files, `${each.label}: no change`).toEqual([]);
                }
              }
            }

            for (const [k, id] of seeded.ids.entries()) {
              expect(
                yield* seeded.repository.diff(id, id),
                `commit ${k} with itself: no change`,
              ).toEqual([]);
            }
          }),
        );

        expect([...seen].sort(), "the generator reaches every tag").toEqual(
          ["Binary", "Deleted", "Modified", "New", "Text"].sort(),
        );
        expect(empty, "the generator reaches files with no line").toBeGreaterThan(1);
        expect(withoutEnd, "the generator reaches a last line with no end").toBeGreaterThan(1);
        expect(crlf, "the generator reaches lines that end in CRLF").toBeGreaterThan(0);
        expect(
          shifted,
          "the generator reaches a changed block below an inserted line",
        ).toBeGreaterThan(0);
      }),
    run,
  );

  // Plant: drop the binary check, (c) red; look for a NUL in the whole file, (c) red; look in the first 8001 bytes or 7999, (c) red;
  // look at the new side only, or at the old side only, (c) red; answer `Binary` for a file whose bytes did not change, (b) red.
  it.effect.prop(
    "S24 binary and text: a NUL in the first 8000 bytes of either side is Binary with both blob ids, a NUL only past them is Text, and a binary file whose bytes did not change has no line",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = everyEditClass(editCarrier(texture));

        const binary = new Set([
          "(c) a NUL in the first 8000 bytes on one side",
          "(c) a NUL at byte 8000, binary",
          "(n) a binary edit with other bytes",
          "(n) the same binary edit on a base that differs in another file",
          "(a) a binary file made a link",
          "(a) a link made a binary file",
        ]);

        // What the class of a case says its content is, whatever the model says: a NUL among the first 8000 bytes is binary, a NUL
        // later is a line like any other, and bytes that did not change hold no line.
        const wantedContent = (each: EditCase): "Binary" | "Text" | undefined => {
          if (each.classes.some((label) => binary.has(label))) {
            return "Binary";
          }

          return each.classes.includes("(c) a NUL at byte 8001, text") ||
            each.label.startsWith("a mode-only change of ")
            ? "Text"
            : undefined;
        };

        let checked = 0;

        yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(carrier.history, DEFAULT);

            for (const each of carrier.cases) {
              const wanted = wantedContent(each);

              if (wanted !== undefined) {
                checked += 1;

                const files = yield* answered(
                  seeded.repository.diff(idAt(seeded.ids, each.from), idAt(seeded.ids, each.to)),
                  each.label,
                );

                const [file, ...rest] = files === undefined ? [] : encodeDiff(files);
                expect(rest, `${each.label}: one changed file`).toEqual([]);
                expect(file?.content._tag, `${each.label}: ${wanted}`).toBe(wanted);

                if (
                  file !== undefined &&
                  Predicate.isTagged(file, "Modified") &&
                  Predicate.isTagged(file.content, "Binary")
                ) {
                  expect(file.before.blob, `${each.label}: the two blobs are named`).not.toBe(
                    file.after.blob,
                  );
                }

                const lines =
                  file !== undefined && Predicate.isTagged(file.content, "Text")
                    ? file.content.lines
                    : undefined;

                if (each.classes.includes("(c) a NUL at byte 8001, text")) {
                  expect(
                    lines?.length ?? 0,
                    `${each.label}: a NUL past 8000 bytes is a line like any other`,
                  ).toBeGreaterThan(0);
                }

                if (each.label.startsWith("a mode-only change of ")) {
                  expect(lines, `${each.label}: bytes that did not change hold no line`).toEqual(
                    [],
                  );
                }
              }
            }
          }),
        );

        expect(
          checked,
          "the generator reaches binary files, text files and a binary file's mode",
        ).toBeGreaterThan(8);
      }),
    run,
  );

  // Plant: decode with replacement, (e) red; decode a binary file's bytes too, (c) red; name the last such file and not the
  // first, (e) red; read the lines before the limits are checked, red; fail `patchId` on the same bytes, (e) red.
  it.effect.prop(
    "S19 not UTF-8: diff over a text file whose lines are not UTF-8 fails with NotUtf8 naming the first such file by path bytes, after the limits, while patchId over the same edit answers an id and a binary file's bytes never fail",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = everyEditClass(editCarrier(texture));
        const p = texture.parts[0] ?? "";

        const bad = carrier.cases.filter(
          (each) => diffModel(each.before, each.after).kind === "not-utf8",
        );
        expect(bad.length, "the generator reaches files that are not UTF-8").toBeGreaterThan(1);

        const two = carrier.cases.find(
          (each) => each.label === "two latin-1 files, named by bytes",
        );
        const one = carrier.cases.find((each) => each.label === "latin-1 lines");
        const binary = carrier.cases.find(
          (each) => each.label === "a binary file whose bytes are not UTF-8",
        );

        if (two === undefined || one === undefined || binary === undefined) {
          return yield* Effect.die("the carrier holds no such case");
        }

        const ask = <A, E>(
          limits: { readonly files?: number; readonly diff?: number },
          call: (seeded: Seeded) => Effect.Effect<A, E>,
        ) => Effect.scoped(Effect.flatMap(subject.seed(carrier.history, settings(limits)), call));

        const askDiff = (each: EditCase) => (seeded: Seeded) =>
          seeded.repository.diff(idAt(seeded.ids, each.from), idAt(seeded.ids, each.to));

        yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(carrier.history, DEFAULT);

            for (const each of bad) {
              const model = diffModel(each.before, each.after);
              const error = yield* refused(askDiff(each)(seeded), each.label);
              expectFailure(
                error,
                Repository.NotUtf8,
                { path: model.kind === "not-utf8" ? model.path : "" },
                each.label,
              );

              const id = yield* answered(
                seeded.repository.patchId(idAt(seeded.ids, each.from), idAt(seeded.ids, each.to)),
                `${each.label}: patchId`,
              );

              expect(
                id !== undefined && Option.isSome(id),
                `${each.label}: the same bytes have a patch id`,
              ).toBe(true);
            }

            // Two files that are not UTF-8: the one whose path sorts first by UTF-8 bytes, which JavaScript's `<` puts last.
            const named = yield* refused(askDiff(two)(seeded), two.label);
            expectFailure(
              named,
              Repository.NotUtf8,
              { path: `\uE000${p}` },
              "the first path by bytes",
            );

            // Bytes that are not UTF-8 in a binary file are no lines, so nothing fails.
            const files = yield* answered(askDiff(binary)(seeded), binary.label);
            expect(
              files === undefined ? undefined : encodeDiff(files).map((file) => file.content._tag),
            ).toEqual(["Binary"]);
          }),
        );

        // The limits are checked before the lines are read: a files limit under the two files, and a size limit one byte under the
        // content, give their own failures and never `NotUtf8`.
        const many = yield* refused(
          ask({ files: 1 }, askDiff(two)),
          "two files over a limit of one",
        );
        expectFailure(
          many,
          Repository.TooMany,
          { limit: "files", most: 1 },
          "the files limit comes first",
        );

        const bytes = comparedBytes(one.before, one.after);
        const large = yield* refused(
          ask({ diff: bytes - 1 }, askDiff(one)),
          "one byte over the limit",
        );
        expectFailure(
          large,
          Repository.DiffTooLarge,
          { most: bytes - 1 },
          "the size limit comes first",
        );
      }),
    run,
  );
};
