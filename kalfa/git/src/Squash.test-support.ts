// The laws of `squash` (S42 to S46, ticket 1937), run on each adapter's store, in four groups. `RepositoryTest.suite` runs every
// group of SharedLaws.test-support.ts, these with them, so every adapter that runs `RepositoryTest.suite` runs them: a call written once over
// the raw calls must give one answer on both adapters. Each law draws one carrier history
// (`squashCarrier`) whose every class is reached in every run, seeds it, and holds each answer to `squashModel` (the rebase's model read
// for a squash), to the tree ids of the nodes the carrier made for it, and to what `rebase` answers for the same commits.
import { expect, it } from "@effect/vitest";
import { Effect, Option, Result } from "effect";

import type * as Commit from "./Commit.ts";
import type * as CommitId from "./CommitId.ts";
import {
  CANARY,
  committerFrom,
  cutShallow,
  missingId,
  nodeAtIndex,
  SQUASH_AUTHOR_CLASSES,
  SQUASH_CLASSES,
  SQUASH_LABELS,
  SQUASH_MESSAGE_CLASSES,
  squashAuthors,
  squashCarrier,
  squashMessages,
  textureArb,
  TREE_ID,
  toPlain,
  withCanary,
  writtenSize,
  type Committer,
  type FlatSignature,
  type History,
  type SquashCarrier,
  type SquashCase,
  type Texture,
} from "./History.test-support.ts";
import {
  commitIdFrom,
  cycle,
  encodeCommit,
  expectedWrite,
  expectNamedSpan,
  failed,
  flatAt,
  idAt,
  readRefsBack,
  toSignature,
  traced,
  treeAt,
} from "./Laws.test-support.ts";
import {
  everyCommit,
  findCase,
  newSize,
  ownCommits,
  seeding,
  startAt,
  underTicking,
  type Run,
} from "./Rebase.test-support.ts";
import { expectFailure, settings } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import type { Seeded, Subject } from "./RepositoryTest.test-support.ts";

/** What a squash is called with: the case's commits, and an author and message the law picks. */
interface Caller {
  readonly author: FlatSignature;
  readonly message: string;
}

const asked = (seeded: Seeded, each: SquashCase) => ({
  upstream: idAt(seeded.ids, each.upstream),
  commit: idAt(seeded.ids, each.commit),
  onto: idAt(seeded.ids, each.onto),
});

const calling = (each: SquashCase): Caller => ({ author: each.author, message: each.message });

const squashing = (seeded: Seeded, each: SquashCase, caller: Caller = calling(each)) =>
  seeded.repository.squash({
    ...asked(seeded, each),
    author: toSignature(caller.author),
    message: caller.message,
  });

const rebasing = (seeded: Seeded, each: SquashCase) =>
  seeded.repository.rebase(asked(seeded, each));

const everyClass = (made: SquashCarrier): void =>
  expect(
    made.cases.map((each) => each.label),
    "the generator reaches every squash class",
  ).toEqual(SQUASH_CLASSES);

/** The author of the first own commit of a case, oldest first, as the model finds the own commits. */
const firstOwnAuthor = (history: History, each: SquashCase): FlatSignature => {
  const first = ownCommits(history, each)[0];

  if (first === undefined) {
    throw new Error(`${each.label}: the case has no own commit`);
  }

  return nodeAtIndex(history, first).author;
};

/**
 * The answer of a squash the model says makes a commit, checked against the model: some one commit with the one parent `onto`, the tree
 * of the node the carrier made, the caller's author and message byte for byte, and the settings' committer at `seconds`; and the store
 * holds it as the answer gives it, on `onto` alone.
 */
const expectSquashed = (
  seeded: Seeded,
  each: SquashCase,
  caller: Caller,
  committer: Committer,
  seconds: number,
  place: string,
  answer: Option.Option<Commit.Commit>,
) =>
  Effect.gen(function* () {
    const model = each.squashed;

    if (model.kind !== "commit") {
      return yield* Effect.die(new Error(`${place}: the model makes no commit`));
    }

    if (Option.isNone(answer)) {
      return yield* Effect.die(
        new Error(`${place}: the call answered none and the model makes a commit`),
      );
    }

    const written = expectedWrite(
      answer.value.id,
      {
        tree: treeAt(seeded.trees, model.tree),
        parents: [idAt(seeded.ids, each.onto)],
        author: caller.author,
        message: caller.message,
      },
      committer,
      seconds,
    );

    expect(encodeCommit(answer.value), `${place}: the squash commit`).toEqual(written);

    const held = yield* seeded.repository.walk({
      include: [answer.value.id],
      exclude: [idAt(seeded.ids, each.onto)],
    });

    expect(held.map(encodeCommit), `${place}: read back`).toEqual([written]);
  });

/** The own commits of a clean case, as `walk` finds them for the same three ids: the commits the model merged, oldest first, with their authors. */
const expectOwn = (seeded: Seeded, history: History, each: SquashCase) =>
  Effect.gen(function* () {
    const { upstream, commit, onto } = asked(seeded, each);
    const own = ownCommits(history, each);

    if (each.expected.kind === "commits") {
      expect(
        each.expected.steps.map((step) => step.own),
        `${each.label}: the model merges the own commits`,
      ).toEqual(own);
    }

    const found = yield* seeded.repository.walk({ include: [commit], exclude: [upstream, onto] });
    expect(
      found.map((one) => one.id),
      `${each.label}: walk finds the own commits`,
    ).toEqual(own.map((i) => idAt(seeded.ids, i)));
    expect(
      found.map((one) => encodeCommit(one).author),
      `${each.label}: their authors`,
    ).toEqual(own.map((i) => toPlain(nodeAtIndex(history, i).author)));
  });

/** S42: the clean cases. */
export const clean = (subject: Subject, run: Run): void => {
  // Plant: give the squash commit the last rebased commit as its parent, (a) red; take the first rebased commit's tree, (a) red; take
  // the committer from the first own commit, (d) red; leave `onto` out of the exclude of the walk, (n) red; append the own commits'
  // messages after the caller's, (s) red; add a final newline to a message with none, (s) red; take the first own commit's author, (t) red.
  it.effect.prop(
    "S42 squash: for every clean case, some commit with parents [onto], the model's tree, which is the tree of the last commit rebase answers for the same commits, the caller's author and message byte for byte, and the settings' committer at the clock's second; walk finds the commits the model merged, oldest first, with their authors; the old commits read back as before and no ref moves",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const made = squashCarrier(texture);
        everyClass(made);
        const committer = committerFrom(flatAt(texture, 4));
        const cases = made.cases.filter(
          (each) => each.squashed.kind === "commit" && !each.label.startsWith("(f)"),
        );
        expect(cases.length, "the generator reaches clean cases of every group").toBeGreaterThan(
          17,
        );

        yield* seeding(subject, "squashes", made.history, settings({}, committer), (seeded) =>
          Effect.gen(function* () {
            const before = yield* everyCommit(seeded, made.history);

            for (const [k, each] of cases.entries()) {
              const start = startAt(texture, k);
              const seconds = Math.floor(start / 1000);
              const answer = yield* underTicking(squashing(seeded, each), start);
              yield* expectSquashed(
                seeded,
                each,
                calling(each),
                committer,
                seconds,
                each.label,
                answer,
              );
              yield* expectOwn(seeded, made.history, each);

              // The files are the rebase's: the same tree as the last commit a rebase of the same commits makes.
              const rebased = yield* rebasing(seeded, each);
              expect(
                Option.map(answer, (commit) => commit.tree),
                `${each.label}: the rebase's last tree`,
              ).toEqual(Option.fromNullishOr(rebased.at(-1)?.tree));
            }

            // Every class of the caller's message and of the caller's author, on one branch: the call keeps both as given.
            const one = findCase(made, "(a) one commit");
            const messages = squashMessages(
              cycle(texture.words, 3),
              nodeAtIndex(made.history, one.commit).message,
            );
            const authors = squashAuthors(
              flatAt(texture, 5),
              committer,
              firstOwnAuthor(made.history, one),
            );
            expect(
              messages.map(([label]) => label),
              "the generator reaches every class of message",
            ).toEqual(SQUASH_MESSAGE_CLASSES);
            expect(
              authors.map(([label]) => label),
              "the generator reaches every class of author",
            ).toEqual(SQUASH_AUTHOR_CLASSES);

            const callers: ReadonlyArray<readonly [string, Caller]> = [
              ...messages.map(([label, message]): readonly [string, Caller] => [
                `a message, ${label}`,
                { author: one.author, message },
              ]),
              ...authors.map(([label, author]): readonly [string, Caller] => [
                `an author, ${label}`,
                { author, message: one.message },
              ]),
            ];

            for (const [j, [label, caller]] of callers.entries()) {
              const start = startAt(texture, 40 + j);
              const answer = yield* underTicking(squashing(seeded, one, caller), start);
              yield* expectSquashed(
                seeded,
                one,
                caller,
                committer,
                Math.floor(start / 1000),
                `${one.label}, ${label}`,
                answer,
              );
            }

            expect(
              yield* everyCommit(seeded, made.history),
              "the old commits read back as before",
            ).toEqual(before);
            yield* readRefsBack(seeded, made.history, "after every squash");
          }),
        );
      }),
    run,
  );
};

/** S43 and S44: none and empty, and the conflicts and refusals. */
export const empty = (subject: Subject, run: Run): void => {
  // Plant: answer a commit with `onto`'s tree when there are no own commits, (b) red; answer none when the squash commit's tree is
  // `onto`'s, (c) red; check the caller's message before the own commits are read, (v) red.
  it.effect.prop(
    "S43 none and empty: each branch with no own commit answers none and leaves the store as it was, even with a NUL in the caller's message; each branch that is empty or becomes empty answers a commit with the model's tree, which is the tree of onto, and the branch that undoes itself too",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const made = squashCarrier(texture);
        everyClass(made);
        const committer = committerFrom(flatAt(texture, 4));
        const nothing = made.cases.filter((each) => each.squashed.kind === "none");
        const empty = made.cases.filter((each) => each.label.startsWith("(c)"));
        expect(nothing.length, "the generator reaches every branch with no own commit").toBe(3);
        expect(empty.length, "the generator reaches every empty branch").toBe(3);

        yield* seeding(
          subject,
          "nothing and empty",
          made.history,
          settings({}, committer),
          (seeded) =>
            Effect.gen(function* () {
              const nul = nulMessageFor(texture);

              for (const each of nothing) {
                for (const [label, caller] of [
                  ["the drawn caller", calling(each)],
                  ["a NUL in the message", { ...calling(each), message: nul }],
                ] as const) {
                  const quiet = yield* seeded.fingerprint;
                  const answer = yield* squashing(seeded, each, caller);
                  expect(Option.isNone(answer), `${each.label}, ${label}: none`).toBe(true);
                  expect(
                    yield* seeded.fingerprint,
                    `${each.label}, ${label}: nothing was written`,
                  ).toEqual(quiet);
                }
              }

              for (const [k, each] of empty.entries()) {
                const start = startAt(texture, 20 + k);
                const answer = yield* underTicking(squashing(seeded, each), start);
                yield* expectSquashed(
                  seeded,
                  each,
                  calling(each),
                  committer,
                  Math.floor(start / 1000),
                  each.label,
                  answer,
                );
                expect(
                  Option.map(answer, (commit) => commit.tree),
                  `${each.label}: the files of onto`,
                ).toEqual(Option.some(treeAt(seeded.trees, each.onto)));
              }
            }),
        );
      }),
    run,
  );

  // Plant: answer a commit on the tree of the merges before the conflict, (e) red; squash with one three-way merge of `onto` and the tip
  // over their merge base, (x) red; delete the merge check, so the merge commit's first parent line is merged, (f) red; delete the root
  // check, (g) red.
  it.effect.prop(
    "S44 conflicts and refusals: each conflict case fails Conflict with the model's paths, the same paths rebase names; each merge or root case fails CannotRebase as rebase does and writes nothing; a merge commit below the upstream squashes; the old commits read back as before and no ref moves",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const made = squashCarrier(texture);
        everyClass(made);
        const committer = committerFrom(flatAt(texture, 4));
        const conflicts = made.cases.filter((each) => each.squashed.kind === "conflict");
        const refused = made.cases.filter(
          (each) => each.squashed.kind === "merge" || each.squashed.kind === "root",
        );
        expect(
          conflicts.length,
          "the generator reaches every conflict class, and the commit-by-commit one",
        ).toBe(8);
        expect(refused.length, "the generator reaches every refusal").toBe(5);

        yield* seeding(
          subject,
          "conflicts and refusals",
          made.history,
          settings({}, committer),
          (seeded) =>
            Effect.gen(function* () {
              const before = yield* everyCommit(seeded, made.history);

              for (const each of conflicts) {
                const model = each.squashed;

                if (model.kind !== "conflict") {
                  return yield* Effect.die(new Error("the cases are conflicts"));
                }

                expectFailure(
                  yield* failed(squashing(seeded, each), each.label),
                  Repository.Conflict,
                  { paths: model.paths },
                  each.label,
                );
                expectFailure(
                  yield* failed(rebasing(seeded, each), each.label),
                  Repository.Conflict,
                  { paths: model.paths },
                  `${each.label}: rebase names the same paths`,
                );
              }

              for (const each of refused) {
                const model = each.squashed;

                if (model.kind !== "merge" && model.kind !== "root") {
                  return yield* Effect.die(new Error("the cases are refusals"));
                }

                const quiet = yield* seeded.fingerprint;

                expectFailure(
                  yield* failed(squashing(seeded, each), each.label),
                  Repository.CannotRebase,
                  {
                    reason: model.kind,
                    commits: model.commits.map((i) => idAt(seeded.ids, i)).toSorted(),
                  },
                  each.label,
                );

                expect(yield* seeded.fingerprint, `${each.label}: nothing was written`).toEqual(
                  quiet,
                );
              }

              // A merge commit that the upstream reaches is no own commit: the squash goes on from it.
              const below = findCase(made, "(f) a merge commit below the upstream");
              const start = startAt(texture, 90);
              const answer = yield* underTicking(squashing(seeded, below), start);
              yield* expectSquashed(
                seeded,
                below,
                calling(below),
                committer,
                Math.floor(start / 1000),
                below.label,
                answer,
              );

              expect(
                yield* everyCommit(seeded, made.history),
                "the old commits read back as before",
              ).toEqual(before);
              yield* readRefsBack(seeded, made.history, "after every conflict and refusal");
            }),
        );
      }),
    run,
  );
};

/** S45: the order of the checks. */
export const checks = (subject: Subject, run: Run): void => {
  // Plant: leave `onto` out of the walk, so an unknown `onto` fails later or not at all, (h) red; answer none when the walk fails
  // `HistoryTooShort`, (i) red; squash the commits the limit let through, (j) red; check only the squash commit's message, (l) red;
  // check only the squash commit's size, since the rebase's commits are never reachable, (k) red; check the squash commit after the
  // merges, so trees and commits are written, (u) red; count `>=` for `>`, (u) red; size the squash commit with the first own commit's
  // message, (u) red; check the caller's NUL after the first write, (v) red.
  it.effect.prop(
    "S45 the order of the checks: unknown ids fail NoSuchCommit naming the first missing of commit, upstream, onto; a shallow store fails HistoryTooShort; one commit past limits.commits fails TooMany and exactly the limit squashes; a NUL in an own commit or in the caller's message fails NulInMessage; one byte past limits.bytes fails TooLargeToWrite for an own commit's new commit or for the squash commit, and exactly the limit squashes; each failure writes nothing",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const made = squashCarrier(texture);
        everyClass(made);
        const committer = committerFrom(flatAt(texture, 4));
        const base = settings({}, committer);
        const one = findCase(made, "(a) one commit");
        const merging = findCase(made, "(f) one merge commit");
        const nul = made.cases.filter((each) => each.squashed.kind === "nul");
        const nulMessage = nulMessageFor(texture);

        // (h) Unknown ids: the first missing of `commit`, `upstream` and `onto` is named, before anything else is asked, a NUL included.
        yield* seeding(subject, "unknown ids", made.history, base, (seeded) =>
          Effect.gen(function* () {
            const quiet = yield* seeded.fingerprint;
            const given = {
              ...asked(seeded, one),
              author: toSignature(one.author),
              message: one.message,
            };
            const [a, b, c] = [0, 1, 2].map((k) => commitIdFrom(missingId(texture, k, seeded.ids)));

            if (a === undefined || b === undefined || c === undefined) {
              return yield* Effect.die(new Error("no ids"));
            }

            const tree = commitIdFrom(treeAt(seeded.trees, one.commit));
            const known = {
              ...asked(seeded, merging),
              author: given.author,
              message: given.message,
            };

            const asks: ReadonlyArray<
              readonly [string, Parameters<typeof seeded.repository.squash>[0], CommitId.CommitId]
            > = [
              ["commit", { ...given, commit: a }, a],
              ["upstream", { ...given, upstream: a }, a],
              ["onto", { ...given, onto: a }, a],
              ["commit and upstream", { ...given, commit: a, upstream: b }, a],
              ["upstream and onto", { ...given, upstream: b, onto: c }, b],
              ["all three", { ...given, commit: a, upstream: b, onto: c }, a],
              ["a tree's id as onto", { ...given, onto: tree }, tree],
              ["onto, with a merge commit among the own commits", { ...known, onto: a }, a],
              [
                "onto, with a NUL in the caller's message",
                { ...given, onto: a, message: nulMessage },
                a,
              ],
            ];

            for (const [label, ask, named] of asks) {
              expectFailure(
                yield* failed(seeded.repository.squash(ask), label),
                Repository.NoSuchCommit,
                { id: named },
                label,
              );
              expect(yield* seeded.fingerprint, `${label}: nothing was written`).toEqual(quiet);
            }
          }),
        );

        // (i) A shallow store cannot tell what is new: it fails before any other check, and an unknown id comes first.
        const shallow = cutShallow(made.history);

        if (shallow === undefined) {
          return yield* Effect.die(new Error("the carrier has no commit with a parent"));
        }

        yield* seeding(subject, "a shallow store", shallow, base, (seeded) =>
          Effect.gen(function* () {
            const quiet = yield* seeded.fingerprint;

            for (const [label, each, caller] of [
              [one.label, one, calling(one)],
              [merging.label, merging, calling(merging)],
              [
                `${one.label}, a NUL in the caller's message`,
                one,
                { ...calling(one), message: nulMessage },
              ],
            ] as const) {
              expect(
                yield* Effect.map(
                  failed(squashing(seeded, each, caller), label),
                  (error) => error._tag,
                ),
                `${label}: a shallow store`,
              ).toBe("HistoryTooShort");
            }

            const gone = commitIdFrom(missingId(texture, 0, seeded.ids));

            expectFailure(
              yield* failed(
                seeded.repository.squash({
                  ...asked(seeded, one),
                  onto: gone,
                  author: toSignature(one.author),
                  message: one.message,
                }),
                "shallow, unknown",
              ),
              Repository.NoSuchCommit,
              { id: gone },
              "an unknown id comes before the shallow check",
            );
            expect(yield* seeded.fingerprint, "a shallow store: nothing was written").toEqual(
              quiet,
            );
          }),
        );

        // (j) The commits limit: exactly the own commits squashes, one less fails TooMany, and a refusal comes after it.
        const edges = findCase(made, "(k)");
        const owned = ownCommits(made.history, edges).length;
        const many = findCase(made, "(f) three merge commits");
        const manyOwn = ownCommits(made.history, many).length;
        expect(owned, "the branch holds three own commits").toBe(3);

        for (const [limit, each, own] of [
          [owned, edges, owned],
          [owned - 1, edges, owned],
          [manyOwn - 1, many, manyOwn],
        ] as const) {
          yield* seeding(
            subject,
            `a limit of ${limit} commits`,
            made.history,
            settings({ commits: limit }, committer),
            (seeded) =>
              Effect.gen(function* () {
                const quiet = yield* seeded.fingerprint;
                const place = `${each.label}, a limit of ${limit} commits`;

                if (limit >= own) {
                  const start = startAt(texture, 91);
                  const answer = yield* underTicking(squashing(seeded, each), start);
                  yield* expectSquashed(
                    seeded,
                    each,
                    calling(each),
                    committer,
                    Math.floor(start / 1000),
                    place,
                    answer,
                  );
                } else {
                  expectFailure(
                    yield* failed(squashing(seeded, each), place),
                    Repository.TooMany,
                    { limit: "commits", most: limit },
                    place,
                  );
                  expect(yield* seeded.fingerprint, `${place}: nothing was written`).toEqual(quiet);
                }
              }),
          );
        }

        // (l) and (v) A NUL in an own commit's message or in the caller's is found before any commit is made, even on a branch that conflicts.
        expect(
          nul.length,
          "the generator reaches both NUL cases of the own commits and both of the caller",
        ).toBe(4);

        yield* seeding(subject, "a NUL", made.history, base, (seeded) =>
          Effect.gen(function* () {
            for (const each of nul) {
              const quiet = yield* seeded.fingerprint;
              expectFailure(
                yield* failed(squashing(seeded, each), each.label),
                Repository.NulInMessage,
                {},
                each.label,
              );
              expect(yield* seeded.fingerprint, `${each.label}: nothing was written`).toEqual(
                quiet,
              );
            }
          }),
        );

        // (k) The bytes limit, with a committer longer than the old one: a new commit of the rebase of exactly the limit is written, one
        // byte more is not, and the commits before it are not written either. The squash commit, with the last own commit's author and
        // no message, is smaller than every commit of the rebase.
        const longer: Committer = {
          name: `b${"b".repeat(30)}`,
          email: `${"b".repeat(30)}@example.test`,
        };
        const start = startAt(texture, 92);
        const seconds = Math.floor(start / 1000);
        const edge = findCase(made, "(k)");
        const ownEdge = ownCommits(made.history, edge);
        const sizes = ownEdge.map((i) => newSize(made.history, i, longer, seconds));
        const most = Math.max(...sizes);
        expect(
          sizes.at(-1),
          "the last commit is the largest, so the others are written first",
        ).toBe(most);

        const small: Caller = {
          author: nodeAtIndex(made.history, ownEdge.at(-1) ?? edge.commit).author,
          message: "",
        };

        for (const limit of [most, most - 1]) {
          yield* seeding(
            subject,
            `a limit of ${limit} bytes`,
            made.history,
            settings({ bytes: limit }, longer),
            (seeded) =>
              Effect.gen(function* () {
                const quiet = yield* seeded.fingerprint;
                const place = `${edge.label}, a limit of ${limit} bytes`;

                if (limit === most) {
                  const answer = yield* underTicking(squashing(seeded, edge, small), start);
                  yield* expectSquashed(seeded, edge, small, longer, seconds, place, answer);
                } else {
                  expectFailure(
                    yield* failed(underTicking(squashing(seeded, edge, small), start), place),
                    Repository.TooLargeToWrite,
                    { most: limit },
                    place,
                  );
                  expect(yield* seeded.fingerprint, `${place}: nothing was written`).toEqual(quiet);
                }
              }),
          );
        }

        // (u) The squash commit alone is past the limit: every commit of the rebase is well within it, and nothing is written.
        const large = findCase(made, SQUASH_LABELS.large);

        const squashSize = writtenSize({
          tree: TREE_ID,
          parents: [TREE_ID],
          author: large.author,
          committer,
          seconds,
          message: large.message,
        });

        const rebaseSizes = ownCommits(made.history, large).map((i) =>
          newSize(made.history, i, committer, seconds),
        );
        expect(
          Math.max(...rebaseSizes),
          "every commit of the rebase is well within the limit",
        ).toBeLessThan(squashSize - 1);

        for (const limit of [squashSize, squashSize - 1]) {
          yield* seeding(
            subject,
            `a limit of ${limit} bytes for the squash commit`,
            made.history,
            settings({ bytes: limit }, committer),
            (seeded) =>
              Effect.gen(function* () {
                const quiet = yield* seeded.fingerprint;
                const place = `${large.label}, a limit of ${limit} bytes`;

                if (limit === squashSize) {
                  const answer = yield* underTicking(squashing(seeded, large), start);
                  yield* expectSquashed(
                    seeded,
                    large,
                    calling(large),
                    committer,
                    seconds,
                    place,
                    answer,
                  );
                } else {
                  expectFailure(
                    yield* failed(underTicking(squashing(seeded, large), start), place),
                    Repository.TooLargeToWrite,
                    { most: limit },
                    place,
                  );
                  expect(yield* seeded.fingerprint, `${place}: nothing was written`).toEqual(quiet);
                }
              }),
          );
        }
      }),
    run,
  );
};

/** S46: the span. */
export const span = (subject: Subject, run: Run): void => {
  // Plant: write squash as a helper over the public service, so `git.walk` and `git.rebase` show as children: red; annotate the first
  // line of the caller's message, (s) red; leave `kalfa.git.commit` out: red; annotate the caller's name or email: red.
  it.effect.prop(
    "S46 the span: each call ends one git.squash span with the commits it was asked with, how many own commits went in and the squash commit, or how many paths conflicted, and no child span of a raw call; no attribute holds a message, a name, an email or a path, the caller's included",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const made = squashCarrier(texture, CANARY);
        const config = settings({}, { name: `${CANARY}-bot`, email: `${CANARY}-bot@example.test` });

        const caller: Caller = {
          author: {
            name: `${CANARY}-author`,
            email: `${CANARY}-author@example.test`,
            seconds: 1_700_000_000,
            offset: "+0000",
          },
          message: `${CANARY}-message\n\nCo-authored-by: ${CANARY}-co <${CANARY}-co@example.test>\n`,
        };

        yield* seeding(subject, "spans", withCanary(made.history), config, (seeded) =>
          Effect.gen(function* () {
            const secrets = [CANARY, ...seeded.hidden];
            const clean = findCase(made, "(a) three commits");
            const nothing = findCase(made, "(b) the commit is reached by the upstream");
            const conflicting = findCase(
              made,
              "(e) both change a one-line file to different lines",
            );

            for (const each of [clean, nothing, conflicting]) {
              const ran = yield* traced(Effect.result(squashing(seeded, each, caller)));
              const place = each.label;
              const args = asked(seeded, each);

              const named = ran.spans
                .filter((span) => span.name.startsWith("git."))
                .map((span) => span.name);
              expect(named, `${place}: no span of a raw call`).toEqual(["git.squash"]);

              const expected: Record<string, unknown> = {
                "vcs.ref.base.revision": args.upstream,
                "vcs.ref.head.revision": args.commit,
                "kalfa.git.onto": args.onto,
              };

              if (each.squashed.kind === "conflict") {
                expect(Result.isFailure(ran.answer), `${place}: the squash conflicts`).toBe(true);
                expectNamedSpan(
                  place,
                  ran.spans,
                  "git.squash",
                  { ...expected, "kalfa.git.conflicts": each.squashed.paths.length },
                  ["kalfa.git.commit"],
                  secrets,
                );
              } else {
                expect(Result.isSuccess(ran.answer), `${place}: the squash answers`).toBe(true);
                const answer = Result.isSuccess(ran.answer) ? ran.answer.success : Option.none();
                const owned = each.expected.kind === "commits" ? each.expected.steps.length : 0;

                expectNamedSpan(
                  place,
                  ran.spans,
                  "git.squash",
                  {
                    ...expected,
                    "kalfa.git.commits": owned,
                    ...(Option.isSome(answer) ? { "kalfa.git.commit": answer.value.id } : {}),
                  },
                  ["kalfa.git.conflicts", ...(Option.isSome(answer) ? [] : ["kalfa.git.commit"])],
                  secrets,
                );
              }
            }

            expect(
              clean.expected.kind === "commits" ? clean.expected.steps.length : 0,
              "the clean case makes commits",
            ).toBe(3);
          }),
        );
      }),
    run,
  );
};

/** A caller's message with a NUL byte in its middle, from the run's drawn words. */
const nulMessageFor = (texture: Texture): string => {
  const word = cycle(texture.words, 7);

  return `${word}\u0000${word}\n`;
};
