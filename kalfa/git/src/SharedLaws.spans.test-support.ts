// The laws of the spans (S9): each call ends one span, with its attributes and no secret.
// One group of the shared laws of Repository: `GROUPS` in SharedLaws.test-support.ts names it, so `RepositoryTest.suite`
// runs it on every adapter, and MemoryRepository.spans.test.ts runs it on the memory one.
import { expect, it } from "@effect/vitest";
import type { Tracer } from "effect";
import { Effect, Option, Predicate, Result } from "effect";

import * as Commit from "./Commit.ts";
import type * as CommitId from "./CommitId.ts";
import * as Diff from "./Diff.ts";
import {
  MERGE_CLASSES,
  basesModel,
  diffLines,
  diffModel,
  editCarrier,
  withCanary,
  isAncestorModel,
  mergeCarrier,
  missingId,
  rangeCarrier,
  CANARY,
  textureArb,
  walkModel,
  type History,
  type MergeCase,
} from "./History.test-support.ts";
import {
  commitIdFrom,
  conflictPaths,
  expectNamedSpan,
  idAt,
  mergeArgs,
  mergedTree,
  refNameFrom,
  seedEach,
  traced,
  treeAt,
} from "./Laws.test-support.ts";
import { settings } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import type { Seeded } from "./RepositoryTest.test-support.ts";
import { everyShape, pathFrom, type Laws } from "./SharedChecks.test-support.ts";
import * as Tree from "./Tree.ts";

/** What a span holds beyond what a call's arguments say, and what it must not hold. */
interface Extra {
  readonly present: Record<string, unknown>;
  readonly absent: ReadonlyArray<string>;
}

const NO_EXTRA: Extra = { present: {}, absent: [] };

const NOTHING_PATCHED: Extra = { present: {}, absent: ["kalfa.git.patch"] };

const patched = (id: Option.Option<string>): Extra =>
  Option.isSome(id) ? { present: { "kalfa.git.patch": id.value }, absent: [] } : NOTHING_PATCHED;

/** What a span of `diff` holds beyond its arguments: how many files and how many lines the answer has. */
const counted = (files: ReadonlyArray<typeof Diff.FileChange.Type>): Extra => ({
  present: {
    "kalfa.git.files": files.length,
    "kalfa.git.lines": files.reduce(
      (total, each) =>
        total + (Predicate.isTagged(each.content, "Text") ? each.content.lines.length : 0),
      0,
    ),
  },
  absent: [],
});

/** One span named `git.<call>`, ended, with the attributes, none of them a bare key and none holding a secret. */
const expectSpan = (
  place: string,
  spans: ReadonlyArray<Tracer.NativeSpan>,
  call: string,
  expected: Record<string, unknown>,
  secrets: ReadonlyArray<string>,
): Record<string, unknown> => {
  const gits = spans.filter((span) => span.name.startsWith("git."));
  expect(
    gits.map((span) => span.name),
    `${place}: one span`,
  ).toEqual([`git.${call}`]);
  const span = gits[0];
  expect(span?.status._tag, `${place}: the span ended`).toBe("Ended");
  const attributes = Object.fromEntries(span?.attributes ?? []);
  expect(attributes, `${place}: the attributes`).toMatchObject(expected);

  for (const key of Object.keys(attributes)) {
    expect(["id", "ref", "count"], `${place}: the key ${key} is not bare`).not.toContain(key);
  }

  const text = JSON.stringify(Object.values(attributes));

  for (const secret of secrets) {
    expect(text.includes(secret), `${place}: no attribute holds ${secret}`).toBe(false);
  }

  return attributes;
};

/** The span of `editTree` for an edit that makes a tree and for one that fails, each on a history whose paths and bytes hold the canary. */
const editSpans = (
  seeded: Seeded,
  history: History,
  tip: CommitId.CommitId,
  missing: CommitId.CommitId,
) => {
  const last = history.nodes[history.nodes.length - 1]?.files[0];

  const changes = new Map<Tree.Path, Uint8Array | "absent">([
    [pathFrom(`${CANARY}-edit/${CANARY}-new`), new TextEncoder().encode(`${CANARY}-content\n`)],
  ]);

  if (last !== undefined) {
    changes.set(pathFrom(last.path), "absent");
  }

  const edit: Repository.Edit = changes;

  return [
    {
      call: "editTree",
      note: "a tree made",
      run: Effect.map(seeded.repository.editTree(tip, edit), (tree): Extra => ({
        present: { "kalfa.git.tree": tree },
        absent: [],
      })),
      expected: { "vcs.ref.base.revision": tip, "kalfa.git.changes": edit.size },
    },
    {
      call: "editTree",
      note: "an unknown base",
      run: Effect.map(Effect.result(seeded.repository.editTree(missing, edit)), (): Extra => ({
        present: {},
        absent: ["kalfa.git.tree"],
      })),
      expected: { "vcs.ref.base.revision": missing, "kalfa.git.changes": edit.size },
    },
  ];
};

/** The spans of `readFile` and `readText`: found or not, and the size only for a file. The path and the bytes are never an attribute. */
const reading = (seeded: Seeded, history: History, tip: CommitId.CommitId) => {
  const last = history.nodes.length - 1;
  const file = history.nodes[last]?.files[0];
  const size = file?.content.length ?? 0;
  const there = pathFrom(file?.path ?? "none");
  const gone = pathFrom(`${CANARY}-gone`);

  const calls: ReadonlyArray<{
    readonly call: string;
    readonly run: (path: Tree.Path) => Effect.Effect<Option.Option<unknown>, unknown>;
  }> = [
    { call: "readFile", run: (path) => seeded.repository.readFile(tip, path) },
    { call: "readText", run: (path) => seeded.repository.readText(tip, path) },
  ];

  return calls.flatMap(({ call, run }) => [
    {
      call,
      note: "a file",
      run: Effect.map(run(there), (): Extra => ({
        present: { "kalfa.git.found": true, "kalfa.git.bytes": size },
        absent: [],
      })),
      expected: { "vcs.ref.head.revision": tip },
    },
    {
      call,
      note: "no file",
      run: Effect.map(run(gone), (): Extra => ({
        present: { "kalfa.git.found": false },
        absent: ["kalfa.git.bytes"],
      })),
      expected: { "vcs.ref.head.revision": tip },
    },
  ]);
};

/** The span of `readFiles`: how many paths were asked for, how many files they hold and their size, and never a path or a byte. */
const readingMany = (seeded: Seeded, history: History, tip: CommitId.CommitId) => {
  const files = history.nodes[history.nodes.length - 1]?.files ?? [];
  const paths = [...files.map((each) => pathFrom(each.path)), pathFrom(`${CANARY}-gone`)];
  const bytes = files.reduce((total, each) => total + each.content.length, 0);
  const missing = commitIdFrom("e".repeat(40));

  return [
    {
      call: "readFiles",
      note: "some files",
      run: Effect.as(seeded.repository.readFiles(tip, paths), NO_EXTRA),
      expected: {
        "vcs.ref.head.revision": tip,
        "kalfa.git.paths": paths.length,
        "kalfa.git.files": files.length,
        "kalfa.git.bytes": bytes,
      },
    },
    {
      call: "readFiles",
      note: "an unknown commit",
      run: Effect.as(Effect.result(seeded.repository.readFiles(missing, paths)), {
        present: {},
        absent: ["kalfa.git.files", "kalfa.git.bytes"],
      }),
      expected: { "vcs.ref.head.revision": missing, "kalfa.git.paths": paths.length },
    },
  ];
};

/** S9: the spans. */
export const spans: Laws = (subject, run) => {
  // Plant: name a span `Repository.walk`; annotate the author's name; put the walk's ids under a bare `include`; name
  // the span of `writeCommit` `Repository.writeCommit`; annotate the written message or the settings' committer;
  // leave `kalfa.git.from` out of `moveRef`, or put it in when `from` is none. Slice 2: annotate a diffed path, or a line's text,
  // (k) red; let `rangePatchId` call the wrapped calls, three spans: red; give `kalfa.git.files` the count of lines, or
  // `kalfa.git.lines` the count of files, red; put `kalfa.git.base` on a range that has no one merge base: red.
  // Ticket 1937: let `squash` call the wrapped `walk` or `rebase`, so a child span shows: red; annotate the caller's message or name: red.
  // Ticket 1935, slice 1: annotate the path a read asked for, or the bytes, (a) red; let `readText` call the wrapped `readFile`, two spans:
  // red; set `kalfa.git.bytes` on a read that found no file: red; leave `kalfa.git.found` out: red.
  // Ticket 4446: put the paths `readFiles` was asked for in its span: red; count the paths as `kalfa.git.files`: red.
  it.effect.prop(
    "S9 spans: each call, the write and merge calls too, ends one span named git.<call> with the attributes the plan gives, and leaks nothing",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const seen = everyShape(texture)
          .filter((shape) => shape.history.nodes.length > 0)
          .map((shape) => ({ label: shape.label, history: withCanary(shape.history, true) }));

        // The committer of the settings is a canary too, so a span that names the committer is seen.
        const config = settings({}, { name: `${CANARY}-bot`, email: `${CANARY}-bot@example.test` });

        yield* seedEach(subject, seen, config, (seeded, shape) =>
          Effect.gen(function* () {
            const ids = seeded.ids;
            const a = idAt(ids, 0);
            const b = idAt(ids, ids.length - 1);
            const merged = basesModel(shape.history, ids.length - 1, 0).map((i) => idAt(ids, i));

            // What a span holds only when the call has an answer to hold: the patch id, and none for no change.
            const calls: ReadonlyArray<{
              readonly call: string;
              readonly note?: string;
              readonly run: Effect.Effect<Extra, unknown>;
              readonly expected: Record<string, unknown>;
            }> = [
              {
                call: "readCommit",
                run: Effect.as(seeded.repository.readCommit(b), NO_EXTRA),
                expected: { "vcs.ref.head.revision": b },
              },
              {
                call: "readRefs",
                run: Effect.as(
                  seeded.repository.readRefs(refNameFrom("refs/heads/main")),
                  NO_EXTRA,
                ),
                expected: { "kalfa.git.under": "refs/heads/main", "kalfa.git.refs": 1 },
              },
              {
                call: "walk",
                run: Effect.as(seeded.repository.walk({ include: [b], exclude: [] }), NO_EXTRA),
                expected: {
                  "kalfa.git.include": [b],
                  "kalfa.git.exclude": [],
                  "kalfa.git.commits": walkModel(shape.history, [ids.length - 1], []).length,
                },
              },
              {
                call: "mergeBases",
                run: Effect.as(seeded.repository.mergeBases(a, b), NO_EXTRA),
                expected: {
                  "vcs.ref.head.revision": a,
                  "vcs.ref.base.revision": b,
                  "kalfa.git.bases": basesModel(shape.history, 0, ids.length - 1).length,
                },
              },
              {
                call: "isAncestor",
                run: Effect.as(seeded.repository.isAncestor(a, b), NO_EXTRA),
                expected: {
                  "vcs.ref.base.revision": a,
                  "vcs.ref.head.revision": b,
                  "kalfa.git.ancestor": isAncestorModel(shape.history, 0, ids.length - 1),
                },
              },
              {
                call: "patchId",
                note: "two commits",
                run: Effect.map(seeded.repository.patchId(a, b), patched),
                expected: { "vcs.ref.base.revision": a, "vcs.ref.head.revision": b },
              },
              {
                call: "patchId",
                note: "no change",
                run: Effect.as(seeded.repository.patchId(b, b), NOTHING_PATCHED),
                expected: { "vcs.ref.base.revision": b, "vcs.ref.head.revision": b },
              },
              {
                call: "diff",
                note: "two commits",
                run: Effect.map(seeded.repository.diff(a, b), counted),
                expected: { "vcs.ref.base.revision": a, "vcs.ref.head.revision": b },
              },
              {
                call: "diff",
                note: "no change",
                run: Effect.map(seeded.repository.diff(b, b), counted),
                expected: { "vcs.ref.base.revision": b, "vcs.ref.head.revision": b },
              },
              {
                call: "rangePatchId",
                note: `${merged.length} merge bases`,
                run: Effect.map(
                  Effect.result(seeded.repository.rangePatchId({ upstream: a, commit: b })),
                  (result) => {
                    expect(
                      Result.isSuccess(result),
                      `${shape.label}: a range with one merge base answers, any other fails`,
                    ).toBe(merged.length === 1);

                    return Result.isSuccess(result)
                      ? {
                          present: {
                            ...patched(result.success).present,
                            "kalfa.git.base": merged[0],
                          },
                          absent: patched(result.success).absent,
                        }
                      : { present: {}, absent: ["kalfa.git.base", "kalfa.git.patch"] };
                  },
                ),
                expected: { "vcs.ref.base.revision": a, "vcs.ref.head.revision": b },
              },
              ...reading(seeded, shape.history, b),
              ...readingMany(seeded, shape.history, b),
              ...editSpans(seeded, shape.history, b, commitIdFrom(missingId(texture, 7, ids))),
            ];

            const secrets = [CANARY, ...seeded.hidden];

            for (const { call, note, run: effect, expected } of calls) {
              const { answer: extra, spans } = yield* traced(effect);
              const place = `${shape.label}, ${call}${note === undefined ? "" : ` (${note})`}`;
              const attributes = expectSpan(
                place,
                spans,
                call,
                { ...expected, ...extra.present },
                secrets,
              );

              for (const key of extra.absent) {
                expect(Object.keys(attributes), `${place}: no ${key} attribute`).not.toContain(key);
              }
            }

            // The write calls: a commit written and a ref made and moved, each ending one span.
            const tree = treeAt(seeded.trees, 0);

            const author = new Commit.Signature({
              name: `${CANARY}-writer`,
              email: `${CANARY}-writer@example.test`,
              at: { seconds: 1, offset: "+0000" },
            });

            const wrote = yield* traced(
              seeded.repository.writeCommit({
                tree,
                parents: [a],
                author,
                message: `${CANARY}-new\n`,
              }),
            );

            expectSpan(
              `${shape.label}, writeCommit`,
              wrote.spans,
              "writeCommit",
              {
                "kalfa.git.tree": tree,
                "kalfa.git.parents": [a],
                "kalfa.git.commit": wrote.answer.id,
              },
              secrets,
            );

            // A squash is one span too, however it ends: the caller's message and name are never an attribute, and no raw call has a span.
            const squashed = yield* traced(
              Effect.result(
                seeded.repository.squash({
                  upstream: a,
                  commit: b,
                  onto: a,
                  author: new Commit.Signature({
                    name: `${CANARY}-squasher`,
                    email: `${CANARY}-squasher@example.test`,
                    at: { seconds: 1, offset: "+0000" },
                  }),
                  message: `${CANARY}-squash\n`,
                }),
              ),
            );

            expectSpan(
              `${shape.label}, squash`,
              squashed.spans,
              "squash",
              { "vcs.ref.base.revision": a, "vcs.ref.head.revision": b, "kalfa.git.onto": a },
              secrets,
            );

            const ref = refNameFrom("refs/remotes/origin/s9");
            const made = yield* traced(
              seeded.repository.moveRef({ ref, from: Option.none(), to: b }),
            );

            const madeAttributes = expectSpan(
              `${shape.label}, moveRef making a ref`,
              made.spans,
              "moveRef",
              { "vcs.ref.head.name": ref, "vcs.ref.head.revision": b },
              secrets,
            );

            expect(
              Object.keys(madeAttributes),
              `${shape.label}: a move from none has no expected id`,
            ).not.toContain("kalfa.git.from");

            const moved = yield* traced(
              seeded.repository.moveRef({ ref, from: Option.some(b), to: a }),
            );

            expectSpan(
              `${shape.label}, moveRef moving a ref`,
              moved.spans,
              "moveRef",
              { "vcs.ref.head.name": ref, "vcs.ref.head.revision": a, "kalfa.git.from": b },
              secrets,
            );
          }),
        );

        // The diff of edits whose every path and line holds the canary: the span says how many files and lines, and no path or line.
        const marked = { ...texture, parts: texture.parts.map((part) => `${CANARY}${part}`) };
        const editing = editCarrier(marked);

        yield* seedEach(
          subject,
          [{ label: "edits", history: editing.history }],
          config,
          (seeded, shape) =>
            Effect.gen(function* () {
              const secrets = [CANARY, ...seeded.hidden];
              let counts = 0;

              for (const each of editing.cases) {
                const model = diffModel(each.before, each.after);

                if (model.kind === "files") {
                  counts += 1;
                  const from = idAt(seeded.ids, each.from);
                  const to = idAt(seeded.ids, each.to);
                  const made = yield* traced(seeded.repository.diff(from, to));

                  expectSpan(
                    `${shape.label}, diff of ${each.label}`,
                    made.spans,
                    "diff",
                    {
                      "vcs.ref.base.revision": from,
                      "vcs.ref.head.revision": to,
                      "kalfa.git.files": model.files.length,
                      "kalfa.git.lines": diffLines(model.files),
                    },
                    secrets,
                  );
                }
              }

              expect(counts, "the generator reaches diffs that answer").toBeGreaterThan(20);

              // A range is one span: the patch id it ends with and the merge base it measured from, and no path or line.
              const ranged = rangeCarrier(marked);

              yield* Effect.scoped(
                Effect.gen(function* () {
                  const range = yield* subject.seed(ranged.history, config);

                  for (const each of ranged.cases) {
                    const args = {
                      upstream: idAt(range.ids, each.upstream),
                      commit: idAt(range.ids, each.commit),
                    };
                    const answer = yield* range.repository.patchId(
                      idAt(range.ids, each.base),
                      args.commit,
                    );
                    const made = yield* traced(range.repository.rangePatchId(args));

                    expect(
                      made.answer,
                      `${each.label}: the range's id is the one from its merge base`,
                    ).toEqual(answer);

                    const attributes = expectSpan(
                      `${shape.label}, rangePatchId of ${each.label}`,
                      made.spans,
                      "rangePatchId",
                      {
                        "vcs.ref.base.revision": args.upstream,
                        "vcs.ref.head.revision": args.commit,
                        "kalfa.git.base": idAt(range.ids, each.base),
                        ...patched(answer).present,
                      },
                      [CANARY, ...range.hidden],
                    );

                    for (const key of patched(answer).absent) {
                      expect(
                        Object.keys(attributes),
                        `${each.label}: no ${key} attribute`,
                      ).not.toContain(key);
                    }
                  }
                }),
              );
            }),
        );

        // The merge calls, on a history whose every path, message and name holds the canary: a merge that is clean ends with
        // the tree it made, one that conflicts with how many paths, and no span names a path.
        const merging = mergeCarrier(texture, CANARY);

        yield* seedEach(
          subject,
          [{ label: "merges", history: withCanary(merging.history) }],
          config,
          (seeded, shape) =>
            Effect.gen(function* () {
              const secrets = [CANARY, ...seeded.hidden];
              const clean = merging.cases.find((each) => each.expected.kind === "clean");
              // The class with the most paths, so a count that is always one is seen.
              const conflicting = merging.cases.find((each) => each.label === MERGE_CLASSES.at(-1));

              if (clean === undefined || conflicting === undefined) {
                return yield* Effect.die("the carrier holds no clean merge or no conflict");
              }

              const args = (merge: MergeCase) => mergeArgs(seeded, merge, false);
              const merged = yield* traced(
                Effect.result(seeded.repository.mergeTrees(args(clean))),
              );
              expectNamedSpan(
                `${shape.label}, a clean mergeTrees`,
                merged.spans,
                "git.mergeTrees",
                {
                  "vcs.ref.base.revision": args(clean).ours,
                  "vcs.ref.head.revision": args(clean).theirs,
                  "kalfa.git.merge_base": args(clean).mergeBase,
                  "kalfa.git.tree": mergedTree(seeded, clean),
                },
                ["kalfa.git.conflicts"],
                secrets,
              );

              const refused = yield* traced(
                Effect.result(seeded.repository.mergeTrees(args(conflicting))),
              );
              expectNamedSpan(
                `${shape.label}, a conflicting mergeTrees`,
                refused.spans,
                "git.mergeTrees",
                {
                  "vcs.ref.base.revision": args(conflicting).ours,
                  "vcs.ref.head.revision": args(conflicting).theirs,
                  "kalfa.git.merge_base": args(conflicting).mergeBase,
                  "kalfa.git.conflicts": conflictPaths(conflicting).length,
                },
                ["kalfa.git.tree"],
                secrets,
              );
            }),
        );
      }),
    run,
  );
};
