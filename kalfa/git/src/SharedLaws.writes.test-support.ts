// The laws of writing (S12 to S14): write a commit, move a ref, merge trees.
// One group of the shared laws of Repository: `GROUPS` in SharedLaws.test-support.ts names it, so `RepositoryTest.suite`
// runs it on every adapter, and MemoryRepository.writes.test.ts runs it on the memory one.
import { expect, it } from "@effect/vitest";
import { Effect, Option, Result } from "effect";

import type * as CommitId from "./CommitId.ts";
import {
  CONFLICT_MERGE_CLASSES,
  MERGE_CLASSES,
  MESSAGE_CLASSES,
  SIGNATURE_CLASSES,
  asWritten,
  committerAccepted,
  committerFrom,
  edgeMessages,
  messageVariants,
  MOVE,
  moveCarrier,
  NUL_CLASSES,
  nulMessages,
  signatureVariants,
  writeSpecs,
  WRITE_SHAPE_CLASSES,
  writtenSize,
  mergeCarrier,
  missingId,
  cutShallow,
  textureArb,
  TREE_ID,
  treeCarrier,
  refQueries,
  type Committer,
  type History,
  type Shape,
} from "./History.test-support.ts";
import {
  clockAt,
  commitIdFrom,
  conflictPaths,
  encodeCommit,
  expectedRefs,
  expectedWrite,
  failed,
  flatAt,
  idAt,
  mergeArgs,
  mergedTree,
  numAt,
  plainRefs,
  readRefsBack,
  refNameFrom,
  seedEach,
  treeAt,
  type Fields,
} from "./Laws.test-support.ts";
import { expectFailure, settings } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import type { Seeded } from "./RepositoryTest.test-support.ts";
import {
  nodeAt,
  expectedCommit,
  everyShape,
  DEFAULT,
  treeIdFrom,
  writeCall,
  type Laws,
} from "./SharedChecks.test-support.ts";
import * as Tree from "./Tree.ts";

/** The refusals S12 reaches in every run, one for each check a write passes before the store is touched. */
const REFUSAL_CLASSES = [
  ...NUL_CLASSES,
  "a tree the store lacks",
  "a commit's id given as the tree",
  "a parent the store lacks",
  "a tree's id given as a parent",
  "a parent the store lacks, second of two",
  "a parent the store lacks, first of two",
];

/** What S13 reaches in every run: the moves that succeed, then the moves refused. */
const MOVE_CLASSES = [
  "making a candidate ref",
  "making a remote ref",
  "moving a branch forward",
  "moving a branch back to an older commit",
  "moving a branch to the commit it is at",
  "from none while the ref exists",
  "from a commit while the ref is at another",
  "from a commit while the ref is gone",
  "making a ref inside a ref's name",
  "making a ref above two refs, which names the first by bytes",
  "to a commit the store lacks",
  "to a tree's id",
  "two moves from one commit at once",
];

/** Writes a commit and reads it back: the answer and the read both hold the fields and the committer of the settings. */
const writeAndRead = (
  repo: Repository.Repository["Service"],
  fields: Fields,
  committer: Committer,
  seconds: number,
  place: string,
) =>
  Effect.gen(function* () {
    const commit = yield* writeCall(repo, fields);
    const expected = expectedWrite(commit.id, fields, committer, seconds);
    expect(encodeCommit(commit), `${place}: what was written`).toEqual(expected);
    expect(encodeCommit(yield* repo.readCommit(commit.id)), `${place}: read back`).toEqual(
      expected,
    );

    return commit;
  });

/** A write that fails with `kind` holding `held`, and leaves the store as it was. */
const refusedWrite = (
  seeded: Seeded,
  fields: Fields,
  kind: abstract new (...args: never[]) => object,
  held: object,
  place: string,
) =>
  Effect.gen(function* () {
    const before = yield* seeded.fingerprint;
    expectFailure(yield* failed(writeCall(seeded.repository, fields), place), kind, held, place);
    expect(yield* seeded.fingerprint, `${place}: nothing was written`).toEqual(before);
  });

/** Every ref the model holds, asked for in every way a caller asks: each ref, each folder, and the places a wrong move would leave one. */
const readModelBack = (
  seeded: Seeded,
  history: History,
  model: ReadonlyMap<string, number>,
  extra: ReadonlyArray<string>,
  place: string,
): Effect.Effect<void, unknown> => {
  const now: History = { ...history, refs: [...model].map(([name, commit]) => ({ name, commit })) };

  return Effect.forEach(
    [...new Set([...refQueries(now), ...extra])],
    (under) =>
      Effect.map(seeded.repository.readRefs(refNameFrom(under)), (refs) => {
        expect(plainRefs(refs), `${place}: refs under ${under}`).toEqual(
          expectedRefs(now, seeded.ids, under),
        );
      }),
    { concurrency: 1 },
  );
};

/** S12 to S14: write a commit, move a ref, merge trees. */
export const writes: Laws = (subject, run) => {
  // Plant: delete the NUL check in `make`, so memory writes the message; delete the size check; count the object's
  // characters and not its bytes, so the wide row passes at one byte over; delete the check of the tree; check only
  // the first parent; take the committer from the author; round the clock's second up; write the offset as the
  // machine's zone; trim the message; let `writeCommit` point `refs/heads/main` at the commit.
  it.effect.prop(
    "S12 write a commit: it reads back field for field with the settings' committer at the clock's second and +0000, a seeded commit's own fields give its id, a refusal writes nothing, no ref moves",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const committer = committerFrom(flatAt(texture, 4));
        const config = settings({}, committer);
        const word = texture.words[0] ?? "w";
        const reached = new Set<string>();
        const refused = new Set<string>();

        const histories = [
          ...everyShape(texture).filter((shape) => shape.history.nodes.length > 0),
          { label: "tree carrier", history: treeCarrier(texture).history },
        ].map(({ label, history }) => ({ label, history: asWritten(history, committer) }));

        // Every shape: each class of write, a seeded commit's own fields, and each class of refusal.
        yield* seedEach(subject, histories, config, (seeded, shape) =>
          Effect.gen(function* () {
            const { ids, trees, repository } = seeded;
            const history = shape.history;
            const n = history.nodes.length;
            const author = flatAt(texture, 1);

            for (const [k, spec] of writeSpecs(history, texture).entries()) {
              reached.add(spec.label);
              const seconds = 1_000_000 + numAt(texture, k);
              yield* clockAt(seconds, texture, k + 20);

              yield* writeAndRead(
                repository,
                {
                  tree: spec.tree === "empty" ? treeIdFrom(TREE_ID) : treeAt(trees, spec.tree),
                  parents: spec.parents.map((parent) => idAt(ids, parent)),
                  author,
                  message: `${spec.label}\n`,
                },
                committer,
                seconds,
                `${shape.label}, ${spec.label}`,
              );
            }

            // The first, the last and two drawn commits, written from their own fields: the same commit, so the same id.
            for (const i of new Set([0, n - 1, numAt(texture, 30) % n, numAt(texture, 31) % n])) {
              const node = nodeAt(history, i);
              yield* clockAt(node.committer.seconds, texture, 32 + i);

              const commit = yield* writeCall(repository, {
                tree: treeAt(trees, i),
                parents: node.parents.map((parent) => idAt(ids, parent)),
                author: node.author,
                message: node.message,
              });

              expect(
                encodeCommit(commit),
                `${shape.label}: commit ${i} written from its own fields`,
              ).toEqual(expectedCommit(history, ids, trees, i));
            }

            // Each refusal has a sound tree, sound parents and a small message but the one thing it breaks, so each
            // check is reached; nothing is written, and the clock is whatever it was.
            const sound: Fields = {
              tree: treeAt(trees, 0),
              parents: [idAt(ids, 0)],
              author,
              message: `${word}\n`,
            };

            const lacking = treeIdFrom(missingId(texture, 0, [...ids, ...trees]));
            const gone = commitIdFrom(missingId(texture, 1, [...ids, ...trees]));
            const place = (label: string): string => `${shape.label}, ${label}`;

            for (const [label, message] of nulMessages(word)) {
              refused.add(label);
              yield* refusedWrite(
                seeded,
                { ...sound, message },
                Repository.NulInMessage,
                {},
                place(label),
              );
            }

            for (const [label, bad] of [
              ["a tree the store lacks", lacking],
              ["a commit's id given as the tree", treeIdFrom(idAt(ids, n - 1))],
            ] as const) {
              refused.add(label);
              yield* refusedWrite(
                seeded,
                { ...sound, tree: bad },
                Repository.NoSuchTree,
                { id: bad },
                place(label),
              );
            }

            for (const [label, parents, bad] of [
              ["a parent the store lacks", [gone], gone],
              [
                "a tree's id given as a parent",
                [commitIdFrom(treeAt(trees, n - 1))],
                commitIdFrom(treeAt(trees, n - 1)),
              ],
              ["a parent the store lacks, second of two", [idAt(ids, 0), gone], gone],
              ["a parent the store lacks, first of two", [gone, idAt(ids, 0)], gone],
            ] as const) {
              refused.add(label);
              yield* refusedWrite(
                seeded,
                { ...sound, parents },
                Repository.NoSuchCommit,
                { id: bad },
                place(label),
              );
            }

            yield* readRefsBack(seeded, history, `${shape.label}: after every write and refusal`);
          }),
        );

        expect([...reached].sort(), "the generator reaches every write class").toEqual(
          [...WRITE_SHAPE_CLASSES].sort(),
        );
        expect([...refused].sort(), "the generator reaches every refusal class").toEqual(
          [...REFUSAL_CLASSES].sort(),
        );

        const root = everyShape(texture).find((shape) => shape.label === "one root");

        if (root === undefined) {
          return yield* Effect.die("the generator made no root");
        }

        // The committer is the settings' one, whatever it holds, at each clock: the start of time, a drawn day, a second past 2^32.
        const clocks = [0, 1_700_000_000 + numAt(texture, 40), 4_294_967_296 + numAt(texture, 41)];
        expect(
          committerAccepted(flatAt(texture, 2)).length,
          "the committer classes",
        ).toBeGreaterThan(8);

        for (const [label, person] of committerAccepted(flatAt(texture, 2))) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const seeded = yield* subject.seed(root.history, settings({}, person));

              for (const [k, seconds] of clocks.entries()) {
                yield* clockAt(seconds, texture, 50 + k);

                yield* writeAndRead(
                  seeded.repository,
                  {
                    tree: treeAt(seeded.trees, 0),
                    parents: [idAt(seeded.ids, 0)],
                    author: flatAt(texture, 3),
                    message: `${word}\n`,
                  },
                  person,
                  seconds,
                  `committer ${label}, second ${seconds}`,
                );
              }
            }),
          );
        }

        // Every class of message and of author goes in and comes back whole (a NUL is the refusal above).
        expect(
          messageVariants(word).map(([label]) => label),
          "the generator reaches every message class",
        ).toEqual(MESSAGE_CLASSES);
        expect(
          signatureVariants(flatAt(texture, 1)).map(([label]) => label),
          "the generator reaches every signature class",
        ).toEqual(SIGNATURE_CLASSES);

        yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(root.history, config);
            const second = 1_700_000_000;
            const target = { tree: treeAt(seeded.trees, 0), parents: [idAt(seeded.ids, 0)] };
            yield* clockAt(second, texture, 60);

            for (const [label, message] of messageVariants(word)) {
              if (label !== "a NUL") {
                yield* writeAndRead(
                  seeded.repository,
                  { ...target, author: flatAt(texture, 1), message },
                  committer,
                  second,
                  `message ${label}`,
                );
              }
            }

            for (const [label, author] of signatureVariants(flatAt(texture, 1))) {
              yield* writeAndRead(
                seeded.repository,
                { ...target, author, message: `${word}\n` },
                committer,
                second,
                `author ${label}`,
              );
            }
          }),
        );

        // The limit is on the object's bytes: exactly `limits.bytes` is written and read back, one byte more is refused,
        // with a one-byte, a three-byte and a four-byte character at the edge.
        const second = 1_700_000_000;
        const author = flatAt(texture, 1);

        for (const [label, message] of edgeMessages(word)) {
          const exact = writtenSize({
            tree: TREE_ID,
            parents: ["0".repeat(40)],
            author,
            committer,
            seconds: second,
            message,
          });

          for (const [limit, over] of [
            [exact, false],
            [exact - 1, true],
          ] as const) {
            yield* Effect.scoped(
              Effect.gen(function* () {
                const seeded = yield* subject.seed(
                  root.history,
                  settings({ bytes: limit }, committer),
                );
                const fields = {
                  tree: treeAt(seeded.trees, 0),
                  parents: [idAt(seeded.ids, 0)],
                  author,
                  message,
                };
                const at = `${label}, a limit of ${limit} bytes`;
                yield* clockAt(second, texture, 61);

                if (over) {
                  yield* refusedWrite(
                    seeded,
                    fields,
                    Repository.TooLargeToWrite,
                    { most: limit },
                    at,
                  );
                } else {
                  yield* writeAndRead(seeded.repository, fields, committer, second, at);
                }
              }),
            );
          }
        }
      }),
    run,
  );

  // Plant: refuse a ref outside `refs/heads/`; refuse a move that drops commits; delete the compare with `from`;
  // compare only when `from` is some; delete the check of a ref in the way; delete the check on `to`; read `to` as
  // a commit when it is a tree's id; move the ref before the compare; keep the first `from` for a second move;
  // fill a refused move's `at` from the caller's `from`, or answer none always.
  it.effect.prop(
    "S13 move a ref: each move that succeeds leaves the ref at `to` and every other ref as it was, each stale move, ref in the way or missing commit fails with its error and leaves every ref as it was, and a stale move's RefMoved says where the ref was, none when it was gone",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const { history, names } = moveCarrier(texture);
        const classes = new Set<string>();
        const extra = [
          ...Object.values(names),
          "refs/heads",
          "refs/kalfa/candidates",
          "refs/remotes/origin",
        ];

        yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(history, DEFAULT);
            const repo = seeded.repository;
            const model = new Map<string, number>(
              history.refs.map((ref) => [ref.name, ref.commit]),
            );
            const check = (place: string) => readModelBack(seeded, history, model, extra, place);
            const at = (index: number): CommitId.CommitId => idAt(seeded.ids, index);

            const move = (ref: string, from: Option.Option<number>, to: number) =>
              repo.moveRef({ ref: refNameFrom(ref), from: Option.map(from, at), to: at(to) });

            // Where the model says a ref is: the `at` a refused move must answer.
            const where = (ref: string): Option.Option<CommitId.CommitId> =>
              Option.map(Option.fromNullishOr(model.get(ref)), at);

            // Refused moves first, on the store as the history made it.
            for (const [label, ref, from, to] of [
              ["from none while the ref exists", names.side, Option.none(), MOVE.three],
              [
                "from a commit while the ref is at another",
                names.side,
                Option.some(MOVE.three),
                MOVE.merge,
              ],
              [
                "from a commit while the ref is gone",
                names.gone,
                Option.some(MOVE.three),
                MOVE.merge,
              ],
            ] as const) {
              classes.add(label);
              expectFailure(
                yield* failed(move(ref, from, to), label),
                Repository.RefMoved,
                { ref, at: where(ref) },
                label,
              );
              yield* check(`${label}: no ref moved`);
            }

            for (const [label, ref, other] of [
              ["making a ref inside a ref's name", `${names.main}/x`, names.main],
              [
                "making a ref above two refs, which names the first by bytes",
                "refs/kalfa/candidates",
                names.earlier,
              ],
            ] as const) {
              classes.add(label);

              expectFailure(
                yield* failed(move(ref, Option.none(), MOVE.merge), label),
                Repository.RefInTheWay,
                { ref, other },
                label,
              );
              yield* check(`${label}: no ref moved`);
            }

            for (const [label, to] of [
              [
                "to a commit the store lacks",
                missingId(texture, 5, [...seeded.ids, ...seeded.trees]),
              ],
              ["to a tree's id", treeAt(seeded.trees, 1)],
            ] as const) {
              classes.add(label);

              expectFailure(
                yield* failed(
                  repo.moveRef({
                    ref: refNameFrom(names.branch),
                    from: Option.none(),
                    to: commitIdFrom(to),
                  }),
                  label,
                ),
                Repository.NoSuchCommit,
                { id: to },
                label,
              );
              yield* check(`${label}: no ref moved`);
            }

            // Moves that succeed, one after the other: each leaves the ref at `to`, and no other ref moves.
            for (const [label, ref, from, to] of [
              ["making a candidate ref", names.fresh, Option.none(), MOVE.merge],
              ["making a remote ref", names.remote, Option.none(), MOVE.side],
              ["moving a branch forward", names.main, Option.some(MOVE.main), MOVE.merge],
              [
                "moving a branch back to an older commit",
                names.main,
                Option.some(MOVE.merge),
                MOVE.one,
              ],
              [
                "moving a branch to the commit it is at",
                names.main,
                Option.some(MOVE.one),
                MOVE.one,
              ],
            ] as const) {
              classes.add(label);
              yield* move(ref, from, to);
              model.set(ref, to);
              expect(
                plainRefs(yield* repo.readRefs(refNameFrom(ref))),
                `${label}: the ref is at its new commit`,
              ).toEqual([{ name: ref, commit: at(to) }]);
              yield* check(`${label}: every other ref is as it was`);
            }

            // Two moves from the commit the ref is at, run at once: one wins and the other finds the ref moved.
            classes.add("two moves from one commit at once");
            const racers = [MOVE.merge, MOVE.side];

            const raced = yield* Effect.forEach(
              racers,
              (to) => Effect.result(move(names.main, Option.some(MOVE.one), to)),
              { concurrency: "unbounded" },
            );

            expect(
              raced.filter(Result.isSuccess).length,
              "exactly one of two moves from one commit wins",
            ).toBe(1);

            const [landed] = yield* repo.readRefs(refNameFrom(names.main));

            for (const result of raced.filter(Result.isFailure)) {
              expectFailure(
                result.failure,
                Repository.RefMoved,
                { ref: names.main, at: Option.fromNullishOr(landed?.commit) },
                "the move that lost: the ref is where the winner put it",
              );
            }

            const winner = racers.find((to) => at(to) === landed?.commit);
            expect(winner, "the ref is at the commit of the move that won").toBeDefined();
            model.set(names.main, winner ?? MOVE.one);
            yield* check("two moves from one commit at once: the ref is where the winner put it");

            expect([...classes].sort(), "the generator reaches every move class").toEqual(
              [...MOVE_CLASSES].sort(),
            );

            // A walk: each step reads where its ref is now, and a third of the steps ask from a commit that is wrong.
            const pool = [
              names.main,
              names.side,
              names.candidate,
              names.fresh,
              names.remote,
              names.branch,
              names.gone,
            ];

            const count = history.nodes.length;

            for (let k = 0; k < 18; k++) {
              const ref = pool[numAt(texture, 3 * k) % pool.length] ?? names.main;
              const to = numAt(texture, 3 * k + 1) % count;
              const current = model.get(ref);

              const wrong: Option.Option<number> =
                current === undefined
                  ? Option.some((to + 1) % count)
                  : numAt(texture, 3 * k + 2) % 2 === 1
                    ? Option.none()
                    : Option.some((current + 1) % count);

              const place = `walk ${k}, ${ref}`;

              if (k % 3 === 0) {
                expectFailure(
                  yield* failed(move(ref, wrong, to), place),
                  Repository.RefMoved,
                  { ref, at: where(ref) },
                  place,
                );
              } else {
                yield* move(ref, Option.fromNullishOr(current), to);
                model.set(ref, to);
              }

              yield* check(place);
            }
          }),
        );
      }),
    run,
  );

  // Plant: take ours whenever the sides differ; compare blobs and not modes, so a mode made executable on one side
  // comes back as it was; treat a change on both sides as theirs; name every changed path and not only the conflicting
  // ones; delete the check that the three are commits, so a missing id is a defect; leave the merged tree out of the
  // store, so a commit written on it fails with NoSuchTree; read the history, so a shallow store fails.
  it.effect.prop(
    "S14 merge trees: a clean merge gives the tree of the files the model gives and makes it when the store lacks it, a conflict names the model's paths and no others, ours and theirs swapped give the same answer, a shallow store answers, and an id that is no commit is NoSuchCommit",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const made = mergeCarrier(texture);
        expect(
          made.cases.map((each) => each.label),
          "the generator reaches every merge class",
        ).toEqual([...MERGE_CLASSES]);
        expect(
          made.cases.filter((each) => each.expected.kind === "conflict").map((each) => each.label),
          "the model finds a conflict in exactly the conflict classes",
        ).toEqual(CONFLICT_MERGE_CLASSES);

        const shallow = cutShallow(made.history);

        if (shallow === undefined) {
          return yield* Effect.die("the carrier has no commit with a parent");
        }

        const histories: ReadonlyArray<Shape> = [
          { label: "merges", history: made.history },
          { label: "merges, shallow", history: shallow },
        ];

        const trees = new Map<string, Tree.TreeId>();

        yield* seedEach(subject, histories, DEFAULT, (seeded, shape) =>
          Effect.gen(function* () {
            const repo = seeded.repository;

            for (const merge of made.cases) {
              // Swapped, the answer is the same: a clean merge gives one tree and a conflict names the same paths.
              for (const swapped of shape.label === "merges" ? [false, true] : [false]) {
                const place = `${shape.label}, ${merge.label}${swapped ? ", ours and theirs swapped" : ""}`;
                const answer = yield* Effect.result(
                  repo.mergeTrees(mergeArgs(seeded, merge, swapped)),
                );

                if (merge.expected.kind === "clean") {
                  expect(Result.isSuccess(answer), `${place}: a clean merge answers a tree`).toBe(
                    true,
                  );

                  if (Result.isSuccess(answer)) {
                    expect(answer.success, `${place}: the tree of the files the model gives`).toBe(
                      mergedTree(seeded, merge),
                    );
                    trees.set(merge.label, answer.success);
                  }
                } else {
                  expect(Result.isFailure(answer), `${place}: a conflict is a failure`).toBe(true);

                  if (Result.isFailure(answer)) {
                    expectFailure(
                      answer.failure,
                      Repository.Conflict,
                      { paths: conflictPaths(merge) },
                      place,
                    );
                  }
                }
              }
            }

            // A commit the store lacks, and a tree's id, in each place a commit goes: nothing else is asked first.
            const first = made.cases[0];
            const real = seeded.trees.find((id) => id !== TREE_ID);

            if (first === undefined || real === undefined) {
              return yield* Effect.die("the carrier holds no merge or no tree with files");
            }

            const args = mergeArgs(seeded, first, false);
            const gone = commitIdFrom(missingId(texture, 7, [...seeded.ids, ...seeded.trees]));

            for (const [label, bad] of [
              ["a commit the store lacks", gone],
              ["a tree's id", commitIdFrom(real)],
            ] as const) {
              for (const [place, asked] of [
                ["the merge base", { ...args, mergeBase: bad }],
                ["ours", { ...args, ours: bad }],
                ["theirs", { ...args, theirs: bad }],
              ] as const) {
                expectFailure(
                  yield* failed(repo.mergeTrees(asked), `${shape.label}, ${label} as ${place}`),
                  Repository.NoSuchCommit,
                  { id: bad },
                  `${shape.label}, ${label} as ${place}`,
                );
              }
            }
          }),
        );

        // With no commit that holds the merged files, the store has no such tree to find: the merge makes it, and a commit
        // can then be written on it.
        const bare = mergeCarrier(texture, "", false);

        yield* seedEach(
          subject,
          [{ label: "merges, no commit holds a merged tree", history: bare.history }],
          DEFAULT,
          (seeded) =>
            Effect.forEach(
              bare.cases.filter((merge) => merge.expected.kind === "clean"),
              (merge) =>
                Effect.gen(function* () {
                  const place = `no answer commit, ${merge.label}`;
                  const tree = yield* seeded.repository.mergeTrees(mergeArgs(seeded, merge, false));
                  expect(tree, `${place}: the same tree as before`).toBe(trees.get(merge.label));

                  const written = yield* writeCall(seeded.repository, {
                    tree,
                    parents: [],
                    author: flatAt(texture, 2),
                    message: "m\n",
                  });

                  expect(
                    (yield* seeded.repository.readCommit(written.id)).tree,
                    `${place}: a commit on the tree`,
                  ).toBe(tree);
                }),
              { concurrency: 1 },
            ),
        );
      }),
    run,
  );
};
