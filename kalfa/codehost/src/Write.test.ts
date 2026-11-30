// F3, F4 and F9: a write as a value. F3 holds that a write gives a program nothing to carry it out with but a writer of its kind; F4 that the
// README's recorders, each kind's writer built over the context's one, still see each write once and the host still holds it; F9 that `Write`
// and every writer are frozen, so no program re-points a constructor or a writer for the code after it. F6, that a writer
// carries a write only to its own layer's host, is in `github/CodeHostGitHub.test.ts`, since it builds GitHub hosts too; F10, the GitHub
// half of F9, is in `github/Frozen.test.ts`. F9's moves are in `Moves.test-support.ts`, shared with F10. They run in memory on every pull
// request.
import { expect, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import { Effect, HashMap, Option, Schema } from "effect";
import { SEED, withMost } from "./CodeHost.test-support.ts";
import * as CodeHost from "./CodeHost.ts";
import {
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
import { commentHost, labels, probe, type Recorded, recordedMemory, seeded } from "./Write.test-support.ts";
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
      expect(reachedCommits(commitWorlds), "the commit generator reaches every class").toBe(COMMIT_REACHED);
      expect(reachedComments(commentWorlds), "the comment generator reaches every class").toBe(COMMENT_REACHED);

      const posted = new Comment.Comment({
        id: Schema.decodeSync(Comment.CommentId)(comments.id),
        link: Schema.decodeSync(Comment.Link)(`https://host.invalid/${commentWorlds.here}/issues/1#c-${comments.id}`),
      });

      const writes = [
        ...commitWorlds.commits.map((each) => {
          const write = Write.Write.commit(each.ask);

          return [`commit ${each.label}`, write, () => write.answered(commitWorlds.c0)] as const;
        }),
        ...commentWorlds.held.flatMap((target) =>
          commentWorlds.texts.map((text) => {
            const write = Write.Write.comment(target.on, text.text);

            return [`comment ${target.label}, ${text.label}`, write, () => write.answered(posted)] as const;
          }),
        ),
      ];

      for (const [label, write, answered] of writes) {
        expect(yield* probe(write, []), `${label}: no key of a write gives an Effect`).toEqual([]);
        expect(Reflect.ownKeys(write).toSorted(), `${label}: its own keys are answered, attributes and name`).toEqual([
          "answered",
          "attributes",
          "name",
        ]);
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
  "F4 the README's recorder over the memory host sees each drawn commit and comment once, with its name, attributes and what answered gives of the answer, and the host holds what it wrote",
  { commits: commitScene, comments: commentScene },
  ({ commits, comments }) =>
    Effect.gen(function* () {
      const commitWorlds = commitWorld(commits);
      const commentWorlds = commentWorld(comments);
      expect(reachedCommits(commitWorlds), "the commit generator reaches every class").toBe(COMMIT_REACHED);
      expect(reachedComments(commentWorlds), "the comment generator reaches every class").toBe(COMMENT_REACHED);

      for (const each of commitWorlds.commits) {
        const seen: Array<Recorded> = [];
        const write = Write.Write.commit(each.ask);

        const { made, after } = yield* Effect.gen(function* () {
          const writer = yield* CodeHost.CommitWriter;
          const made = yield* writer.write(write);

          return { made, after: yield* MemoryHost.get };
        }).pipe(Effect.provide(recordedMemory(seeded(commitWorlds.seed), seen)));

        expect(seen, `${each.label}: the recorder sees the write once, with its name and attributes`).toEqual([
          { name: "commit", attributes: write.attributes, answered: { "vcs.ref.head.revision": made } },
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

        expect(seen, `${target.label}: the recorder sees the write once, with its name and attributes`).toEqual([
          {
            name: "comment",
            attributes: write.attributes,
            answered: { "kalfa.codehost.comment.id": posted.id, "kalfa.codehost.comment.link": posted.link },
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

/** Whether `host` holds the commit `id` in `repository`. */
const holdsCommit = (host: MemoryHost.Host, repository: HostCommit.HostCommit["repository"], id: CommitId) =>
  Option.isSome(Option.flatMap(HashMap.get(host.repositories, repository), (store) => HashMap.get(store.commits, id)));

// F9. Plant: drop `Object.freeze` from `Write`; drop it from `writerOf`; `Object.seal` or `Object.preventExtensions` in its place on `Write`;
// freeze the writers in `MemoryHost.layer` and not in `writerOf`; export a fresh `{ ...Internal.Write }` from `Write.ts`.
it.effect.prop(
  "F9 Write.Write and every writer are frozen: each move a program could make on one is refused and leaves every key, its value and its prototype as they were, and every write after it is the real one and reaches the real host",
  { commits: commitScene, comments: commentScene },
  ({ commits, comments }) =>
    Effect.gen(function* () {
      const commitWorlds = commitWorld(commits);
      const commentWorlds = commentWorld(comments);
      expect(reachedCommits(commitWorlds), "the commit generator reaches every class").toBe(COMMIT_REACHED);
      expect(reachedComments(commentWorlds), "the comment generator reaches every class").toBe(COMMENT_REACHED);

      const posted = new Comment.Comment({
        id: Schema.decodeSync(Comment.CommentId)(comments.id),
        link: Schema.decodeSync(Comment.Link)(`https://host.invalid/${commentWorlds.here}/issues/1#c-${comments.id}`),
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

              expect(write, `(o1) ${each.label}: the commit is a real write`).toBeInstanceOf(CommitWrite);
              expect(write.attributes, `(o1) ${each.label}: it names the ask`).toEqual(
                new CommitWrite(each.ask).attributes,
              );
            }

            for (const target of commentWorlds.held) {
              for (const text of commentWorlds.texts) {
                const write = Write.Write.comment(target.on, text.text);

                expect(write, `(o1) ${target.label}, ${text.label}: the comment is a real write`).toBeInstanceOf(
                  CommentWrite,
                );
                expect(write.attributes, `(o1) ${target.label}, ${text.label}: it names the target`).toEqual(
                  new CommentWrite({ on: target.on, text: text.text }).attributes,
                );
              }
            }
          }),
        );

        for (const each of commitWorlds.commits) {
          // (o2) a commit writer `writerOf` makes: the write after the move reaches its adapter, once.
          const calls: Calls = { asks: [] };
          const writer = writerOf("commit", countingCommits(Effect.succeed(commitWorlds.c1), calls));

          yield* tampered(
            `(o2) writerOf commit, ${each.label}`,
            writer,
            forgedCommits,
            move,
            Effect.gen(function* () {
              yield* writer.write(Write.Write.commit(each.ask));

              expect(calls.asks.map(encodedAsk), `(o2) ${each.label}: the adapter is handed the ask once`).toEqual([
                encodedAsk(each.ask),
              ]);
            }),
          );

          // (o4) the memory host's commit writer: the host holds, after the write, a commit it did not hold before, so an answer
          // the host already held, as a forged writer's is, does not pass.
          yield* Effect.gen(function* () {
            const held = yield* CodeHost.CommitWriter;

            yield* tampered(
              `(o4) memory commit writer, ${each.label}`,
              held,
              forgedCommits,
              move,
              Effect.gen(function* () {
                const before = yield* MemoryHost.get;
                const made = yield* held.write(Write.Write.commit(each.ask));
                const after = yield* MemoryHost.get;

                expect(
                  holdsCommit(before, each.ask.repository, made),
                  `(o4) ${each.label}: the commit is new to the host`,
                ).toBe(false);
                expect(holdsCommit(after, each.ask.repository, made), `(o4) ${each.label}: the host holds it`).toBe(
                  true,
                );
              }),
            );
          }).pipe(Effect.provide(MemoryHost.layer(seeded(commitWorlds.seed), withMost(1000))));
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

          // (o5) the memory host's comment writer: the host holds the comment after.
          yield* Effect.gen(function* () {
            const held = yield* CodeHost.CommentWriter;

            yield* tampered(
              `(o5) memory comment writer, ${target.label}`,
              held,
              forgedComments,
              move,
              Effect.gen(function* () {
                const made = yield* held.write(Write.Write.comment(target.on, commentWorlds.line));
                const after = yield* MemoryHost.get;

                expect(
                  after.comments.map((each) => ({ id: each.id, on: targetKey(each.on), text: each.text })),
                  `(o5) ${target.label}: the host holds the comment`,
                ).toEqual([{ id: made.id, on: targetKey(target.on), text: commentWorlds.line }]);
              }),
            );
          }).pipe(Effect.provide(MemoryHost.layer(commentHost(commentWorlds.seed), withMost(1000))));
        }
      }
    }),
  RUNS,
);
