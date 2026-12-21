// F3, F4, F9, L14 and F11: a write as a value. F3 holds that a write gives a program nothing to carry it out with but a writer of its kind; F4 that the
// recorders of docs/how-to/record-every-write.md, each kind's writer built over the context's one, still see each write once and the host still holds it; F9 that `Write`
// and every writer `writerOf` makes are frozen, so no program re-points a constructor or a writer for the code after it; L14
// that a close note's attributes never name its note; F11 that each write hands its adapter a frozen ask. That each host's own
// writers are frozen is H11 and W7 of `/test`, run by every adapter; F10, over a GitHub grant, is in `github/Frozen.test.ts`. F6, that a
// writer carries a write only to its own layer's host, is in `github/CodeHostGitHub.forgers.test.ts`, since it builds GitHub hosts too. The moves are
// in `Moves.test-support.ts`. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Effect, HashMap, Option, Schema } from "effect";

import { changeScene, changeWorld } from "./ChangeRequest.test-support.ts";
import * as ChangeRequest from "./ChangeRequest.ts";
import { SEED } from "./CodeHost.test-support.ts";
import * as CodeHost from "./CodeHost.ts";
import {
  blanks,
  blankTexts,
  COMMENT_REACHED,
  type CommentCalls,
  commentScene,
  commentWorld,
  countingComments,
  onIssue,
  reachedComments,
  targetKey,
} from "./Comment.test-support.ts";
import * as Comment from "./Comment.ts";
import {
  type Calls,
  COMMIT_REACHED,
  commitScene,
  commitWorld,
  countingCommits,
  encodedAsk,
  reachedCommits,
} from "./HostCommit.test-support.ts";
import * as HostCommit from "./HostCommit.ts";
import { CommentWrite, CommitWrite, writerOf } from "./internal/write.ts";
import * as MemoryHost from "./MemoryHost.ts";
import { MOVES, tampered } from "./Moves.test-support.ts";
import {
  commentHost,
  labels,
  probe,
  type Recorded,
  recordedMemory,
  seeded,
} from "./Write.test-support.ts";
import * as Write from "./Write.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

// F3. Plant: add a public `get ask()` that gives the write's ask; keep the ask in a public field; give `Write` a public `static run(write)` that
// gives a write's ask; keep `answered` a prototype method.
it.effect.prop(
  "F3 a write gives a program nothing to carry it out with: its own keys are answered, attributes and name, its prototype's only constructor with no symbol, its class has no static of its own, answered gives no Effect, no key gives one, its statics included, and its constructor is its kind's class",
  { commits: commitScene, comments: commentScene },
  ({ commits, comments }) =>
    Effect.gen(function* () {
      const commitWorlds = commitWorld(commits);
      const commentWorlds = commentWorld(comments);
      expect(reachedCommits(commitWorlds), "the commit generator reaches every class").toBe(
        COMMIT_REACHED,
      );
      expect(reachedComments(commentWorlds), "the comment generator reaches every class").toBe(
        COMMENT_REACHED,
      );

      const posted = new Comment.Posted({
        id: Schema.decodeSync(Comment.CommentId)(comments.id),
        link: Schema.decodeSync(Comment.Link)(
          `https://host.invalid/${commentWorlds.here}/issues/1#c-${comments.id}`,
        ),
      });

      const writes = [
        ...commitWorlds.commits.map((each) => {
          const write = Write.Write.commit(each.ask);

          return [`commit ${each.label}`, write, () => write.answered(commitWorlds.c0)] as const;
        }),
        ...commentWorlds.held.flatMap((target) =>
          commentWorlds.texts.map((text) => {
            const write = Write.Write.comment(target.on, text.text);

            return [
              `comment ${target.label}, ${text.label}`,
              write,
              () => write.answered(posted),
            ] as const;
          }),
        ),
      ];

      for (const [label, write, answered] of writes) {
        expect(yield* probe(write, []), `${label}: no key of a write gives an Effect`).toEqual([]);
        expect(
          Reflect.ownKeys(write).toSorted(),
          `${label}: its own keys are answered, attributes and name`,
        ).toEqual(["answered", "attributes", "name"]);
        expect(
          Reflect.ownKeys(Reflect.getPrototypeOf(write) ?? {}),
          `${label}: its prototype's only key is constructor`,
        ).toEqual(["constructor"]);
        expect(
          labels(write),
          `${label}: and it reaches nothing more, and its class's statics only what every class has`,
        ).toEqual([
          "answered",
          "attributes",
          "constructor",
          "name",
          "static length",
          "static name",
          "static prototype",
        ]);
        expect(
          Object.getOwnPropertySymbols(Reflect.getPrototypeOf(write) ?? {}),
          `${label}: no symbol on the prototype`,
        ).toEqual([]);
        expect(Effect.isEffect(answered()), `${label}: answered gives no Effect`).toBe(false);
        expect(write.constructor, `${label}: its constructor is its kind's class`).toBe(
          write.name === "commit" ? CommitWrite : CommentWrite,
        );
      }
    }),
  RUNS,
);

// F4. Plant: let a writer carry each write twice; let the memory host's comment adapter answer without keeping the comment.
it.effect.prop(
  "F4 the recorder of docs/how-to/record-every-write.md over the memory host sees each drawn commit and comment once, with its name, attributes and what answered gives of the answer, and the host holds what it wrote",
  { commits: commitScene, comments: commentScene },
  ({ commits, comments }) =>
    Effect.gen(function* () {
      const commitWorlds = commitWorld(commits);
      const commentWorlds = commentWorld(comments);
      expect(reachedCommits(commitWorlds), "the commit generator reaches every class").toBe(
        COMMIT_REACHED,
      );
      expect(reachedComments(commentWorlds), "the comment generator reaches every class").toBe(
        COMMENT_REACHED,
      );

      for (const each of commitWorlds.commits) {
        const seen: Array<Recorded> = [];
        const write = Write.Write.commit(each.ask);

        const { made, after } = yield* Effect.gen(function* () {
          const writer = yield* CodeHost.CommitWriter;
          const made = yield* writer.write(write);

          return { made, after: yield* MemoryHost.get };
        }).pipe(Effect.provide(recordedMemory(seeded(commitWorlds.seed), seen)));

        expect(
          seen,
          `${each.label}: the recorder sees the write once, with its name and attributes`,
        ).toEqual([
          {
            name: "commit",
            attributes: write.attributes,
            answered: { "vcs.ref.head.revision": made },
          },
        ]);
        expect(
          Option.isSome(
            Option.flatMap(HashMap.get(after.repositories, each.ask.repository), (store) =>
              HashMap.get(store.commits, made),
            ),
          ),
          `${each.label}: and the host holds the commit`,
        ).toBe(true);
      }

      for (const target of commentWorlds.held) {
        const seen: Array<Recorded> = [];
        const write = Write.Write.comment(target.on, commentWorlds.line);

        const { posted, after } = yield* Effect.gen(function* () {
          const writer = yield* CodeHost.CommentWriter;
          const posted = yield* writer.write(write);

          return { posted, after: yield* MemoryHost.get };
        }).pipe(Effect.provide(recordedMemory(commentHost(commentWorlds.seed), seen)));

        expect(
          seen,
          `${target.label}: the recorder sees the write once, with its name and attributes`,
        ).toEqual([
          {
            name: "comment",
            attributes: write.attributes,
            answered: {
              "kalfa.codehost.comment.id": posted.id,
              "kalfa.codehost.comment.link": posted.link,
            },
          },
        ]);
        expect(
          after.comments.map((each) => ({ id: each.id, on: targetKey(each.on), text: each.text })),
          `${target.label}: and the host holds the comment`,
        ).toEqual([{ id: posted.id, on: targetKey(target.on), text: commentWorlds.line }]);
      }
    }),
  RUNS,
);

// ---------------------------------------------------------------------------------------------------------
// F9: the moves a program could make on `Write` or a writer, to re-point it for the code after it
// ---------------------------------------------------------------------------------------------------------

// F9. Plant: drop `Object.freeze` from `Write`; drop it from `writerOf`; `Object.seal` or `Object.preventExtensions` in its place on `Write`;
// freeze the writers in `MemoryHost.layer` and not in `writerOf` ((o2), (o3) red, and H11, W7); export a fresh `{ ...Internal.Write }`
// from `Write.ts`. Its old (o4) and (o5), the memory host's own writers, are H11 (o8) and W7 (o9) of `/test` on the "memory" runner
// (`MemoryHost.test.ts`), which every adapter runs: the after-check there is H1's and W1's, stronger than (o4)'s and (o5)'s.
it.effect.prop(
  "F9 Write.Write and every writer writerOf makes are frozen: each move a program could make on one is refused and leaves every key, its value and its prototype as they were, and every write after it is the real one and reaches its adapter",
  { commits: commitScene, comments: commentScene },
  ({ commits, comments }) =>
    Effect.gen(function* () {
      const commitWorlds = commitWorld(commits);
      const commentWorlds = commentWorld(comments);
      expect(reachedCommits(commitWorlds), "the commit generator reaches every class").toBe(
        COMMIT_REACHED,
      );
      expect(reachedComments(commentWorlds), "the comment generator reaches every class").toBe(
        COMMENT_REACHED,
      );

      const posted = new Comment.Posted({
        id: Schema.decodeSync(Comment.CommentId)(comments.id),
        link: Schema.decodeSync(Comment.Link)(
          `https://host.invalid/${commentWorlds.here}/issues/1#c-${comments.id}`,
        ),
      });
      // A forger's constructors make a real write, but of another ask: the fork, and an issue of the look-alike repository.
      const forgedWrite = {
        commit: (ask: HostCommit.HostCommit) =>
          new CommitWrite(new HostCommit.HostCommit({ ...ask, repository: commitWorlds.fork })),
        comment: (_on: Comment.Target, text: Comment.Text) =>
          new CommentWrite({ on: onIssue(commentWorlds.there, 1), text }),
      };
      // A forger's writers answer as a host would, and ask the host nothing.
      const forgedCommits = { write: () => Effect.succeed(commitWorlds.c0) };
      const forgedComments = { write: () => Effect.succeed(posted) };

      for (const move of MOVES) {
        // (o1) `Write.Write`, as the public module gives it: the constructors after the move make the real writes.
        yield* tampered(
          "(o1) Write.Write",
          Write.Write,
          forgedWrite,
          move,
          Effect.sync(() => {
            for (const each of commitWorlds.commits) {
              const write = Write.Write.commit(each.ask);

              expect(write, `(o1) ${each.label}: the commit is a real write`).toBeInstanceOf(
                CommitWrite,
              );
              expect(write.attributes, `(o1) ${each.label}: it names the ask`).toEqual(
                new CommitWrite(each.ask).attributes,
              );
            }

            for (const target of commentWorlds.held) {
              for (const text of commentWorlds.texts) {
                const write = Write.Write.comment(target.on, text.text);

                expect(
                  write,
                  `(o1) ${target.label}, ${text.label}: the comment is a real write`,
                ).toBeInstanceOf(CommentWrite);
                expect(
                  write.attributes,
                  `(o1) ${target.label}, ${text.label}: it names the target`,
                ).toEqual(new CommentWrite({ on: target.on, text: text.text }).attributes);
              }
            }
          }),
        );

        for (const each of commitWorlds.commits) {
          // (o2) a commit writer `writerOf` makes: the write after the move reaches its adapter, once.
          const calls: Calls = { asks: [] };
          const writer = writerOf(
            "commit",
            countingCommits(Effect.succeed(commitWorlds.c1), calls),
          );

          yield* tampered(
            `(o2) writerOf commit, ${each.label}`,
            writer,
            forgedCommits,
            move,
            Effect.gen(function* () {
              yield* writer.write(Write.Write.commit(each.ask));

              expect(
                calls.asks.map(encodedAsk),
                `(o2) ${each.label}: the adapter is handed the ask once`,
              ).toEqual([encodedAsk(each.ask)]);
            }),
          );
        }

        for (const target of commentWorlds.held) {
          // (o3) a comment writer `writerOf` makes: the write after the move reaches its adapter, once.
          const calls: CommentCalls = { asks: [] };
          const writer = writerOf("comment", countingComments(Effect.succeed(posted), calls));

          yield* tampered(
            `(o3) writerOf comment, ${target.label}`,
            writer,
            forgedComments,
            move,
            Effect.gen(function* () {
              yield* writer.write(Write.Write.comment(target.on, commentWorlds.line));

              expect(
                calls.asks.map((ask) => ({ on: targetKey(ask.on), text: ask.text })),
                `(o3) ${target.label}: the adapter is handed the target and text once`,
              ).toEqual([{ on: targetKey(target.on), text: commentWorlds.line }]);
            }),
          );
        }
      }
    }),
  RUNS,
);

// ---------------------------------------------------------------------------------------------------------
// L14: a close note, as a value
// ---------------------------------------------------------------------------------------------------------

// L14. Plant: add the note, or its length, to the close note's `attributes`; keep the note in a public field; let the constructor keep the
// caller's id object, so a later change to it re-points the write.
it.effect.prop(
  "L14 a close note's attributes name its repository and number only, never the note, its writer is handed the note byte for byte and the id as it was when made, what answered keeps is the comment's id and link, and a blank note is refused when made",
  { comments: commentScene, blank: blanks },
  ({ comments, blank }) =>
    Effect.gen(function* () {
      const world = commentWorld(comments);
      const posted = new Comment.Posted({
        id: Schema.decodeSync(Comment.CommentId)(comments.id),
        link: Schema.decodeSync(Comment.Link)(
          `https://host.invalid/${world.here}/pull/1#c-${comments.id}`,
        ),
      });

      for (const target of world.targets.a) {
        if (target.on._tag !== "OnChangeRequest") throw new Error("(a) holds change requests");
        const asked = target.on.id;

        for (const text of world.texts) {
          const label = `${target.label}, ${text.label}`;
          const id = new ChangeRequest.ChangeRequestId(asked);
          const write = Write.Write.closeNote(id, text.text);
          Reflect.set(id, "repository", world.there);
          const handed: Array<{ readonly id: unknown; readonly note: string }> = [];
          const writer = writerOf("closeNote", (ask) => {
            handed.push({ id: ask.id, note: ask.note });
            return Effect.succeed(posted);
          });

          expect(write.name, label).toBe("closeNote");
          expect(write.attributes, `${label}: the repository and number only`).toEqual({
            "kalfa.codehost.repository": asked.repository,
            "vcs.change.id": String(asked.number),
          });
          expect(Reflect.ownKeys(write).toSorted(), label).toEqual([
            "answered",
            "attributes",
            "name",
          ]);
          for (const object of [write, write.attributes]) {
            expect(Object.isFrozen(object), label).toBe(true);
          }
          expect(write.answered(posted), `${label}: the comment's id and link`).toEqual({
            "kalfa.codehost.comment.id": posted.id,
            "kalfa.codehost.comment.link": posted.link,
          });
          expect(yield* writer.write(write), label).toBe(posted);
          expect(handed, `${label}: the writer gets the id as made and the note as given`).toEqual([
            { id: asked, note: text.text },
          ]);

          const kept = JSON.stringify([write, write.attributes, write.answered(posted)]);
          for (const secret of [world.mark, text.text]) {
            expect(kept, `${label}: no part of the note`).not.toContain(secret);
          }
        }

        for (const [label, text] of blankTexts(blank)) {
          expect(
            () => Reflect.apply(Write.Write.closeNote, undefined, [asked, text]),
            `${target.label}, ${label}`,
          ).toThrow();
        }
      }
    }),
  RUNS,
);

// ---------------------------------------------------------------------------------------------------------
// F11: the ask a write hands its adapter
// ---------------------------------------------------------------------------------------------------------

// F11. Plant: in `internal/write.ts`, drop the outer `Object.freeze` in `CloseWrite` ((c) red), or `Object.freeze(owned)` there ((c) red);
// the same two in `CloseNoteWrite` ((n) red); drop the outer freeze in `OpenWrite`, the inner one, or `Object.freeze(owned.source)` ((o) red);
// drop the freeze in `DeleteBranchWrite` ((d) red); drop the freeze of the commit or of its branch in `CommitWrite` ((m) red); drop the
// freeze of the comment's ask, its target or the target's id in `CommentWrite` ((t) red).
it.effect.prop(
  "F11 each write hands its adapter a frozen ask, and each object the ask holds frozen too: a delete branch, a commit on a branch and onto a new branch, a comment on an issue and on a change request, an open from the same repository and from a fork, a close and a close note",
  { change: changeScene, commits: commitScene, comments: commentScene },
  ({ change, commits, comments }) =>
    Effect.gen(function* () {
      const world = changeWorld(change);
      const commitWorlds = commitWorld(commits);
      const commentWorlds = commentWorld(comments);
      expect(reachedCommits(commitWorlds), "the commit generator reaches every class").toBe(
        COMMIT_REACHED,
      );
      expect(reachedComments(commentWorlds), "the comment generator reaches every class").toBe(
        COMMENT_REACHED,
      );
      const id = new ChangeRequest.ChangeRequestId(world.open.id);
      const posted = new Comment.Posted({
        id: Schema.decodeSync(Comment.CommentId)(comments.id),
        link: Schema.decodeSync(Comment.Link)(
          `https://host.invalid/${world.repository}/pull/${id.number}#c-${comments.id}`,
        ),
      });
      const reached: Array<string> = [];
      const unfrozen: Array<string> = [];
      const frozen = (label: string, objects: Record<string, object>) => {
        reached.push(label);
        for (const [name, object] of Object.entries(objects)) {
          // The kind and the field only, so a red names each part in full.
          const part = `${label.slice(0, 3)} ${name}`;
          if (!Object.isFrozen(object) && !unfrozen.includes(part)) unfrozen.push(part);
        }
      };

      // (d) a branch deletion.
      const branch = world.branches[0];
      if (branch === undefined) throw new Error("(d) the world holds a branch");
      yield* writerOf("deleteBranch", (ask) => {
        frozen("(d)", { ask });
        return Effect.void;
      }).write(Write.Write.deleteBranch(branch.repository, branch.name, branch.commit));

      // (m) each drawn commit on a branch, with every kind of change, and a commit onto a new branch.
      const branchKinds = new Set<string>();
      for (const each of [
        ...commitWorlds.commits,
        { label: "new branch", ask: commitWorlds.asks.newFresh },
      ]) {
        branchKinds.add(each.ask.on._tag);
        yield* writerOf("commit", (ask) => {
          frozen(`(m) ${each.label}`, { ask, "ask.on": ask.on });
          return Effect.succeed(commitWorlds.c1);
        }).write(Write.Write.commit(each.ask));
      }
      expect([...branchKinds].toSorted(), "(m) reaches both kinds of branch").toEqual([
        "NewBranch",
        "OnBranch",
      ]);

      // (t) a comment on each held target: issues and change requests.
      const targetKinds = new Set<string>();
      for (const target of commentWorlds.held) {
        targetKinds.add(target.on._tag);
        yield* writerOf("comment", (ask) => {
          frozen(`(t) ${target.label}`, { ask, "ask.on": ask.on, "ask.on.id": ask.on.id });
          return Effect.succeed(posted);
        }).write(Write.Write.comment(target.on, commentWorlds.line));
      }
      expect([...targetKinds].toSorted(), "(t) reaches both kinds of target").toEqual([
        "OnChangeRequest",
        "OnIssue",
      ]);

      // (o) an open of each of the world's asks: the source in the same repository, and in a fork.
      for (const [index, asked] of world.asks.entries()) {
        yield* writerOf("open", (ask) => {
          frozen(`(o) ${index}`, { ask, "ask.ask": ask.ask, "ask.ask.source": ask.ask.source });
          return Effect.succeed(world.open);
        }).write(Write.Write.open(world.repository, asked));
      }

      // (c) a close.
      yield* writerOf("close", (ask) => {
        frozen("(c)", { ask, "ask.id": ask.id });
        return Effect.succeed(world.closed);
      }).write(Write.Write.close(id));

      // (n) a close note.
      yield* writerOf("closeNote", (ask) => {
        frozen("(n)", { ask, "ask.id": ask.id });
        return Effect.succeed(posted);
      }).write(Write.Write.closeNote(id, world.note));

      expect(
        reached.map((label) => label.slice(0, 3)).filter((tag, at, all) => all.indexOf(tag) === at),
        "every adapter was reached",
      ).toEqual(["(d)", "(m)", "(t)", "(o)", "(c)", "(n)"]);
      expect(
        unfrozen,
        `every ask, and each object it holds, is frozen; not frozen: ${unfrozen.join(", ")}`,
      ).toEqual([]);
    }),
  RUNS,
);
