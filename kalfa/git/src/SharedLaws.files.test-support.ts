// The laws of reading a file (S25 to S28) and many files in one call (S47 and S48).
// One group of the shared laws of Repository: `GROUPS` in SharedLaws.test-support.ts names it, so `RepositoryTest.suite`
// runs it on every adapter, and MemoryRepository.files.test.ts runs it on the memory one.
import { expect, it } from "@effect/vitest";
import { Effect, Option, Result } from "effect";

import {
  blobId,
  readCarrier,
  type ReadCarrier,
  type ReadCase,
  missingId,
  cutShallow,
  textureArb,
  TREE_ID,
  treeEditCarrier,
  type TreeEditCarrier,
  type TreeEditCase,
  MANY_COUNTS,
  MANY_FAILURES,
  MANY_HOLDS,
  MANY_ORDERS,
  manyCarrier,
  manyModel,
  oneModel,
  type ManyModel,
} from "./History.test-support.ts";
import { commitIdFrom, idAt } from "./Laws.test-support.ts";
import { expectFailure, settings } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import {
  DEFAULT,
  isMissing,
  refused,
  pathFrom,
  readAll,
  everyReadClass,
  editWant,
  expectEdit,
  everyTreeEditClass,
  editing,
  answerTree,
  type Laws,
} from "./SharedChecks.test-support.ts";
import type * as Tree from "./Tree.ts";

/**
 * The reads that stand for the rest: the first `perClass` cases of each set of classes the generator drew, and every case `keep` names.
 * A law that asks git for each read takes these, since each read is a git command and the cases of one class repeat each other.
 */
const sampled = (
  carrier: ReadCarrier,
  perClass: number,
  keep: (each: ReadCase) => boolean = () => false,
): ((each: ReadCase) => boolean) => {
  const seen = new Map<string, number>();
  const chosen = new Set<ReadCase>();

  for (const each of carrier.cases) {
    const key = each.classes.join("|");
    const count = seen.get(key) ?? 0;
    seen.set(key, count + 1);

    if (count < perClass || keep(each)) {
      chosen.add(each);
    }
  }

  return (each) => chosen.has(each);
};

/** The largest new content of the cases that make a tree. */
const largestContent = (carrier: TreeEditCarrier): number =>
  Math.max(
    ...carrier.cases.flatMap((each) =>
      each.intent === "tree"
        ? each.changes.map(([, change]) => (change === "absent" ? 0 : change.length))
        : [],
    ),
  );

/** `pathFrom` of each of these paths, each text read once: the calls name the same paths over and over. */
const pathsOf = (texts: ReadonlyArray<string>): ((text: string) => Tree.Path) => {
  const paths = new Map(texts.map((text) => [text, pathFrom(text)]));

  return (text) => paths.get(text) ?? pathFrom(text);
};

/** The answer of `readFiles` is the model's: each file's own bytes by its path and nothing else, or the one failure. */
const expectMany = (
  place: string,
  result: Result.Result<ReadonlyMap<string, Uint8Array>, unknown>,
  want: ManyModel,
  most: number,
): void => {
  if (want.kind === "files") {
    expect(Result.isSuccess(result), `${place}: answers`).toBe(true);

    if (Result.isSuccess(result)) {
      expect(
        new Map(result.success),
        `${place}: each file, and no path that holds nothing`,
      ).toEqual(want.files);
    }

    return;
  }

  expect(Result.isFailure(result), `${place}: fails`).toBe(true);

  if (Result.isFailure(result)) {
    if (want.kind === "not-a-file") {
      const { path, holds } = want;
      expectFailure(result.failure, Repository.NotAFile, { path, holds }, place);
    } else {
      expectFailure(result.failure, Repository.FileTooLarge, { path: want.path, most }, place);
    }
  }
};

/** S25 to S28: read a file. S47 and S48: read many. */
export const files: Laws = (subject, run) => {
  // Plant: answer none for an empty file, (a) red; pass the bytes through a UTF-8 decode and encode, (a) red; match a listed
  // name by its start, (b) red; answer the file above for a path below a file, (b) red.
  it.effect.prop(
    "S25 read a file: every path of every commit's tree reads back as its bytes, exactly; each path of the no-file classes is none, never no bytes and never an error; an empty file is Some of no bytes",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = everyReadClass(readCarrier(texture), ["(a)", "(b)"]);
        const plain = (each: ReadCase) =>
          each.expected.kind === "file" || each.expected.kind === "none";

        const reads = yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(carrier.history, DEFAULT);

            return yield* readAll(seeded, carrier, "reads", DEFAULT.limits.blob, {
              text: false,
              only: plain,
            });
          }),
        );

        const files = carrier.cases.filter((each) => each.expected.kind === "file");
        expect(files.length, "the generator reaches files").toBeGreaterThan(20);
        expect(
          reads - files.length,
          "the generator reaches paths that hold nothing",
        ).toBeGreaterThan(20);
        expect(
          files.some((each) => each.expected.kind === "file" && each.expected.bytes.length === 0),
          "the generator reaches an empty file",
        ).toBe(true);
      }),
    run,
  );

  // Plant: delete the folder check, so a folder answers none, (c) red; read a link's target as its content, (d) red; answer none
  // below a link, (d) red.
  it.effect.prop(
    "S26 not a file: a folder fails NotAFile with holds folder naming the path, a link fails with holds link, and a path below a link fails naming the link",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = everyReadClass(readCarrier(texture), ["(c)", "(d)"]);
        const refusing = (each: ReadCase) => each.expected.kind === "not-a-file";

        yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(carrier.history, DEFAULT);
            yield* readAll(seeded, carrier, "refusals", DEFAULT.limits.blob, { only: refusing });
          }),
        );

        const held = carrier.cases.flatMap((each) =>
          each.expected.kind === "not-a-file"
            ? [`${each.expected.holds} ${each.expected.path === each.path ? "at" : "above"}`]
            : [],
        );

        expect(
          [...new Set(held)].sort(),
          "the generator reaches a folder, a link, and a path below a link",
        ).toEqual(["folder at", "link above", "link at"]);
      }),
    run,
  );

  // Plant: delete the read's size check, (e) red; count `>=` for `>`, (e) red. The folder and link checks come first: a limit of
  // one byte leaves every refusal and every none as it was.
  it.effect.prop(
    "S27 the blob limit never cuts: a file of exactly limits.blob bytes reads, one byte more fails FileTooLarge naming it, from readFile and readText, and a refusal or none comes first",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = readCarrier(texture);
        const sizes = carrier.history.nodes.flatMap((node) =>
          node.files.map((each) => each.content.length),
        );
        const most = Math.max(...sizes);
        expect(most, "the generator reaches a file past 1000 bytes").toBeGreaterThan(1000);

        const large = (limit: number) =>
          carrier.cases.filter(
            (each) => each.expected.kind === "file" && each.expected.bytes.length > limit,
          ).length;

        expect(large(most), "no file is over the largest").toBe(0);
        expect(large(most - 1), "the largest is one byte over").toBeGreaterThan(0);
        expect(large(1), "most files are over one byte").toBeGreaterThan(10);

        // Every file within one byte of the largest is read, the edge of the limit, and two cases of each class beside them.
        const only = sampled(
          carrier,
          2,
          (each) => each.expected.kind === "file" && each.expected.bytes.length >= most - 1,
        );

        for (const limit of [1, most, most - 1]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const seeded = yield* subject.seed(carrier.history, settings({ blob: limit }));
              yield* readAll(seeded, carrier, `a limit of ${limit} bytes`, limit, { only });
            }),
          );
        }

        // Slice 2: `editTree` writes a file of exactly `limits.blob` bytes and refuses one byte more, naming the first path by bytes,
        // and a refused edit leaves the store as it was.
        const edits = everyTreeEditClass(treeEditCarrier(texture));
        const largest = largestContent(edits);

        const sized = (each: TreeEditCase) =>
          each.changes.some(([, change]) => change !== "absent" && change.length === largest);

        expect(
          edits.cases.filter(sized).length,
          "the generator reaches a new content of the largest size",
        ).toBeGreaterThan(0);

        for (const limit of [largest, largest - 1, 1]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const seeded = yield* subject.seed(edits.history, settings({ blob: limit }));
              const chosen = edits.cases.filter((each, k) => sized(each) || k < 4);
              let refusals = 0;

              for (const [k, each] of chosen.entries()) {
                const model = editWant(edits, each, limit);
                const before = yield* seeded.fingerprint;
                const result = yield* editing(seeded, each, k);
                expectEdit(
                  `${each.label}, a limit of ${limit} bytes`,
                  result,
                  model,
                  answerTree(seeded, each),
                );
                refusals += model.kind === "too-large" ? 1 : 0;

                if (model.kind !== "files") {
                  expect(
                    yield* seeded.fingerprint,
                    `${each.label}: a refused edit leaves the store as it was`,
                  ).toEqual(before);
                }
              }

              expect(refusals > 0, `a limit of ${limit} bytes: some edit is too large`).toBe(
                limit < largest,
              );
            }),
          );
        }
      }),
    run,
  );

  // Plant: answer none for an unknown commit, (f) red; check for a shallow store first, (h) red.
  it.effect.prop(
    "S28 unknown commits and shallow stores: an id the store lacks, or a tree's or blob's id, fails NoSuchCommit naming it, never none; a shallow store answers every read",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = readCarrier(texture);
        const shallow = cutShallow(carrier.history);
        expect(shallow, "the carrier has a commit with parents").toBeDefined();
        const first = carrier.cases[0];
        const blob = carrier.history.nodes
          .flatMap((node) => node.files)
          .find((each) => each.content.length > 0);

        const only = sampled(carrier, 1);

        const stores = [
          { label: "whole", history: carrier.history },
          ...(shallow === undefined ? [] : [{ label: "shallow", history: shallow }]),
        ];

        for (const store of stores) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const seeded = yield* subject.seed(store.history, DEFAULT);
              yield* readAll(seeded, carrier, store.label, DEFAULT.limits.blob, { only });

              const lacking = [
                commitIdFrom(missingId(texture, 0, seeded.ids)),
                commitIdFrom(TREE_ID),
                ...(blob === undefined ? [] : [commitIdFrom(blobId(blob.content))]),
                ...seeded.trees
                  .filter((id) => id !== TREE_ID)
                  .slice(0, 1)
                  .map(commitIdFrom),
              ];

              for (const absent of lacking) {
                const calls: ReadonlyArray<readonly [string, Effect.Effect<unknown, unknown>]> = [
                  ["readFile", seeded.repository.readFile(absent, pathFrom(first?.path ?? "x"))],
                  ["readText", seeded.repository.readText(absent, pathFrom(first?.path ?? "x"))],
                ];

                for (const [call, effect] of calls) {
                  const error = yield* refused(effect, `${store.label}: ${call} of ${absent}`);
                  expect(
                    isMissing(error),
                    `${store.label}: ${call} of ${absent} fails with NoSuchCommit`,
                  ).toBe(true);

                  if (isMissing(error)) {
                    expect(error.id, `${store.label}: ${call} names the id it was asked for`).toBe(
                      absent,
                    );
                  }
                }
              }
            }),
          );
        }

        // Slice 2: `editTree` of an id the store lacks, or of a tree's or a blob's id, fails NoSuchCommit naming it; and on a
        // shallow store every edit answers as on a whole one.
        const edits = everyTreeEditClass(treeEditCarrier(texture));
        const cut = cutShallow(edits.history);
        expect(cut, "the edit carrier has a commit with parents").toBeDefined();
        const small: Repository.Edit = new Map([[pathFrom("some/new"), Uint8Array.of(1, 2)]]);
        const blobFile = edits.history.nodes
          .flatMap((node) => node.files)
          .find((each) => each.content.length > 0);

        for (const store of [
          { label: "whole", history: edits.history },
          ...(cut === undefined ? [] : [{ label: "shallow", history: cut }]),
        ]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const seeded = yield* subject.seed(store.history, DEFAULT);

              for (const [k, each] of edits.cases.entries()) {
                if (k % 4 === 0) {
                  expectEdit(
                    `${store.label}: ${each.label}`,
                    yield* editing(seeded, each, k),
                    editWant(edits, each, DEFAULT.limits.blob),
                    answerTree(seeded, each),
                  );
                }
              }

              const lacking = [
                commitIdFrom(missingId(texture, 1, seeded.ids)),
                commitIdFrom(TREE_ID),
                ...(blobFile === undefined ? [] : [commitIdFrom(blobId(blobFile.content))]),
                ...seeded.trees
                  .filter((id) => id !== TREE_ID)
                  .slice(0, 1)
                  .map(commitIdFrom),
              ];

              for (const absent of lacking) {
                const before = yield* seeded.fingerprint;

                const error = yield* refused(
                  seeded.repository.editTree(absent, small),
                  `${store.label}: editTree of ${absent}`,
                );

                expect(
                  isMissing(error),
                  `${store.label}: editTree of ${absent} fails with NoSuchCommit`,
                ).toBe(true);

                if (isMissing(error)) {
                  expect(error.id, `${store.label}: editTree names the id it was asked for`).toBe(
                    absent,
                  );
                }

                expect(yield* seeded.fingerprint, `${store.label}: nothing was written`).toEqual(
                  before,
                );
              }
            }),
          );
        }
      }),
    run,
  );

  // Plant: match git's answers to the paths by position when two files are equal, red on memory by taking each content once; answer
  // the first failure in the caller's order; look at sizes before kinds; skip the size check; compare paths as JavaScript text; answer a
  // path that holds nothing with no bytes; hand two paths of one content the same bytes, or a view into more than the file.
  it.effect.prop(
    "S47 read many files: each path's answer is readFile's own, whatever each path holds and is named, one path or 300, in any order and asked twice; a path that holds nothing is left out; the first path by bytes that is no file is the failure, then the first over the limit; and every answer is the caller's own bytes",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = manyCarrier(texture);
        const { limit, calls } = carrier;
        const tree = carrier.history.nodes[0]?.files ?? [];
        const pathOf = pathsOf(carrier.paths);

        expect(
          calls.length,
          "a call for each failure, count and order, and one for each kind",
        ).toBe(MANY_FAILURES.length * MANY_COUNTS.length * MANY_ORDERS.length + MANY_HOLDS.length);

        for (const call of calls) {
          const kind = manyModel(carrier, call.paths, oneModel(tree, limit)).kind;
          const refuses = call.failures.includes("no file") ? "not-a-file" : "too-large";
          expect(kind, `${call.label}: the call comes to what it is drawn to`).toBe(
            call.failures === "none" ? "files" : refuses,
          );
        }

        yield* Effect.scoped(
          Effect.gen(function* () {
            const { repository, ids } = yield* subject.seed(
              carrier.history,
              settings({ blob: limit }),
            );

            const commit = idAt(ids, 0);
            const one = oneModel(tree, limit);

            // `readFile` of each path by itself is the right answer, and it is the model's. The 300 small files are one kind, so a few stand for them.
            for (const path of carrier.paths.filter(
              (each, k) => k % 30 === 0 || !each.startsWith("bulk"),
            )) {
              const read = yield* Effect.result(repository.readFile(commit, pathFrom(path)));

              const said = Result.match(read, {
                onSuccess: Option.match({
                  onNone: () => ({ kind: "none" as const }),
                  onSome: (bytes) => ({ kind: "file" as const, bytes }),
                }),
                onFailure: (error) =>
                  error instanceof Repository.NotAFile
                    ? { kind: "not-a-file" as const, path: error.path, holds: error.holds }
                    : { kind: "too-large" as const, path: "path" in error ? error.path : "" },
              });

              expect(said, `${path}: readFile answers as the model`).toEqual(one(path));
            }

            for (const call of calls) {
              const want = manyModel(carrier, call.paths, one);
              const paths = call.paths.map(pathOf);
              const read = yield* Effect.result(repository.readFiles(commit, paths));
              expectMany(call.label, read, want, limit);

              if (Result.isSuccess(read) && call.label.includes(MANY_ORDERS[0])) {
                const held = [...read.success.values()];

                expect(
                  held.every((bytes) => bytes.buffer.byteLength === bytes.length),
                  `${call.label}: no file keeps more than its own bytes`,
                ).toBe(true);

                expect(
                  new Set(held.map((bytes) => bytes.buffer)).size,
                  `${call.label}: no two paths share bytes`,
                ).toBe(held.length);

                for (const bytes of held) {
                  bytes.fill(0x21);
                }

                const again = yield* Effect.result(repository.readFiles(commit, paths));
                expectMany(`${call.label}, after its answer was written over`, again, want, limit);
              }
            }

            for (const [i, id] of ids.entries()) {
              const none = yield* repository.readFiles(id, []);
              expect(none.size, `commit ${i}: no paths, no files`).toBe(0);
            }

            const empty = yield* repository.readFiles(idAt(ids, 2), carrier.paths.map(pathOf));
            expect(empty.size, "a commit with no files holds none of the paths").toBe(0);
          }),
        );
      }),
    run,
  );

  // Plant: answer an empty map for no paths before the commit is looked at; look a path up before the commit; check for a shallow store first.
  it.effect.prop(
    "S48 many files of an unknown commit: an id the store lacks, or a tree's or a file's id, fails NoSuchCommit naming it, with no paths, with files and with paths that fail; a shallow store answers as a whole one",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = manyCarrier(texture);
        const { limit, calls } = carrier;
        const tree = carrier.history.nodes[0]?.files ?? [];
        const pathOf = pathsOf(carrier.paths);
        const shallow = cutShallow(carrier.history);
        expect(shallow, "the carrier has a commit with parents").toBeDefined();
        const content = tree.find((each) => each.content.length > 0)?.content;
        const chosen = calls.filter((_, k) => k % MANY_ORDERS.length === 2);

        expect(
          new Set(chosen.map((call) => call.failures)).size,
          "the chosen calls fail in every way",
        ).toBe(MANY_FAILURES.length);

        for (const [label, history] of [
          ["whole", carrier.history],
          ["shallow", shallow ?? carrier.history],
        ] as const) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const { repository, ids, trees } = yield* subject.seed(
                history,
                settings({ blob: limit }),
              );

              const lacking = [
                missingId(texture, 0, ids),
                TREE_ID,
                ...trees.slice(0, 1),
                ...(content === undefined ? [] : [blobId(content)]),
              ].map(commitIdFrom);

              for (const paths of [[], ...chosen.slice(0, 8).map((call) => call.paths)]) {
                for (const id of lacking) {
                  const place = `${label}: ${paths.length} paths of ${id}`;
                  const error = yield* refused(repository.readFiles(id, paths.map(pathOf)), place);
                  expectFailure(error, Repository.NoSuchCommit, { id }, place);
                }
              }

              for (const call of chosen) {
                expectMany(
                  `${label}: ${call.label}`,
                  yield* Effect.result(repository.readFiles(idAt(ids, 0), call.paths.map(pathOf))),
                  manyModel(carrier, call.paths, oneModel(tree, limit)),
                  limit,
                );
              }
            }),
          );
        }
      }),
    run,
  );
};
