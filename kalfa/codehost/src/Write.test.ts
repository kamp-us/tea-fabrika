// F3 and F4: a write as a value. F3 holds that a write gives a program nothing to carry it out with but `Writer`; F4 that the
// README's recorder, a `Writer` built over the context's one, still sees each write once and the host still holds it. F6, that a `Writer`
// carries a write only to its own layer's host, is in `github/CodeHostGitHub.test.ts`, since it builds GitHub hosts too. They run in
// memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Effect, HashMap, Option, Schema } from "effect";
import { SEED } from "./CodeHost.test-support.ts";
import * as CodeHost from "./CodeHost.ts";
import { COMMENT_REACHED, commentScene, commentWorld, reachedComments, targetKey } from "./Comment.test-support.ts";
import * as Comment from "./Comment.ts";
import { COMMIT_REACHED, commitScene, commitWorld, reachedCommits } from "./HostCommit.test-support.ts";
import * as MemoryHost from "./MemoryHost.ts";
import { commentHost, labels, probe, type Recorded, recordedMemory, seeded } from "./Write.test-support.ts";
import * as Write from "./Write.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

// F3. Plant: put `[run]()` back on `Write`; add a public `get effect()` that gives the write's effect; keep the effect in a public field;
// give `Write` a public `static run(write)` that gives a write's effect.
it.effect.prop(
  "F3 a write gives a program nothing to carry it out with: its own keys are name and attributes, its prototype's constructor and answered with no symbol, its class's statics only commit and comment, answered gives no Effect, no key gives one, its statics included, and its constructor is Write",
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
        expect(Reflect.ownKeys(write).toSorted(), `${label}: its own keys are name and attributes`).toEqual([
          "attributes",
          "name",
        ]);
        expect(
          labels(write),
          `${label}: and its prototype's are constructor and answered, with no symbol, and its class's statics only its two constructors`,
        ).toEqual([
          "answered",
          "attributes",
          "constructor",
          "name",
          "static comment",
          "static commit",
          "static length",
          "static name",
          "static prototype",
        ]);
        expect(
          Object.getOwnPropertySymbols(Reflect.getPrototypeOf(write) ?? {}),
          `${label}: no symbol on the prototype`,
        ).toEqual([]);
        expect(Effect.isEffect(answered()), `${label}: answered gives no Effect`).toBe(false);
        expect(write.constructor, `${label}: its constructor is Write`).toBe(Write.Write);
      }
    }),
  RUNS,
);

// F4. Plant: run a comment write's effect when it is made; let `writer` answer without carrying the write out.
it.effect.prop(
  "F4 the README's recorder over the memory host sees each drawn commit and comment once, with its name and attributes, and the host holds what it wrote",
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
          const writer = yield* CodeHost.Writer;
          const made = yield* writer.write(write);

          return { made, after: yield* MemoryHost.MemoryHost.use((controls) => controls.get) };
        }).pipe(Effect.provide(recordedMemory(seeded(commitWorlds.seed), seen)));

        expect(seen, `${each.label}: the recorder sees the write once, with its name and attributes`).toEqual([
          { name: "commit", attributes: write.attributes },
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
          const writer = yield* CodeHost.Writer;
          const posted = yield* writer.write(write);

          return { posted, after: yield* MemoryHost.MemoryHost.use((controls) => controls.get) };
        }).pipe(Effect.provide(recordedMemory(commentHost(commentWorlds.seed), seen)));

        expect(seen, `${target.label}: the recorder sees the write once, with its name and attributes`).toEqual([
          { name: "comment", attributes: write.attributes },
        ]);
        expect(
          after.comments.map((each) => ({ id: each.id, on: targetKey(each.on), text: each.text })),
          `${target.label}: and the host holds the comment`,
        ).toEqual([{ id: posted.id, on: targetKey(target.on), text: commentWorlds.line }]);
      }
    }),
  RUNS,
);
