// F3 and F4: a write as a value. F3 holds that a write gives a program nothing to carry it out with but a writer of its kind; F4 that the
// README's recorders, each kind's writer built over the context's one, still see each write once and the host still holds it. F6, that a writer
// carries a write only to its own layer's host, is in `github/CodeHostGitHub.test.ts`, since it builds GitHub hosts too. They run in
// memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Effect, HashMap, Option, Schema } from "effect";
import { SEED } from "./CodeHost.test-support.ts";
import * as CodeHost from "./CodeHost.ts";
import { COMMENT_REACHED, commentScene, commentWorld, reachedComments, targetKey } from "./Comment.test-support.ts";
import * as Comment from "./Comment.ts";
import { COMMIT_REACHED, commitScene, commitWorld, reachedCommits } from "./HostCommit.test-support.ts";
import { CommentWrite, CommitWrite } from "./internal/write.ts";
import * as MemoryHost from "./MemoryHost.ts";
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

          return { made, after: yield* MemoryHost.MemoryHost.use((controls) => controls.get) };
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

          return { posted, after: yield* MemoryHost.MemoryHost.use((controls) => controls.get) };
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
