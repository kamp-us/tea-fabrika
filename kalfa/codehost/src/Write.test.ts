// F3 and F4: a write as a value. F3 holds that a write gives a program nothing to carry it out with but `Writer`; F4 that the
// README's recorder, a `Writer` built over the context's one, still sees each write once and the host still holds it. They run in
// memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Effect, HashMap, Layer, Option, Result, Schema } from "effect";
import { SEED, withMost } from "./CodeHost.test-support.ts";
import * as CodeHost from "./CodeHost.ts";
import {
  COMMENT_REACHED,
  type CommentSeed,
  commentScene,
  commentWorld,
  reachedComments,
  targetKey,
} from "./Comment.test-support.ts";
import * as Comment from "./Comment.ts";
import { COMMIT_REACHED, commitScene, commitWorld, reachedCommits, type Seed } from "./HostCommit.test-support.ts";
import * as MemoryHost from "./MemoryHost.ts";
import { labels, probe } from "./Write.test-support.ts";
import * as Write from "./Write.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

/** A host holding a seed of commits, built through `hold` and `point`. */
const seeded = (seed: Seed): MemoryHost.Host =>
  seed.repositories.reduce((host, { repository, commits, branches }) => {
    const held = commits.reduce(
      (each, { id, ...commit }) => Result.getOrThrow(MemoryHost.hold(each, repository, id, commit)),
      host,
    );

    return branches.reduce(
      (each, [branch, at]) => Result.getOrThrow(MemoryHost.point(each, repository, branch, Option.some(at))),
      held,
    );
  }, MemoryHost.empty);

/** A host holding a seed of change requests and issues, built through `add` and `file`. */
const commentHost = (seed: CommentSeed): MemoryHost.Host =>
  seed.issues.reduce(
    (host, id) => Result.getOrThrow(MemoryHost.file(host, id)),
    seed.changeRequests.reduce((host, each) => Result.getOrThrow(MemoryHost.add(host, each)), MemoryHost.empty),
  );

/** What a recorder keeps of a write before its answer. */
interface Recorded {
  readonly name: Write.Name;
  readonly attributes: Write.Attributes;
}

/** The README's recorder: a `Writer` built over the context's one, keeping each write it is handed. */
const recording = (seen: Array<Recorded>): Layer.Layer<CodeHost.Writer, never, CodeHost.Writer> =>
  Layer.effect(
    CodeHost.Writer,
    Effect.gen(function* () {
      const inner = yield* CodeHost.Writer;

      return CodeHost.Writer.of({
        write: (write) =>
          inner
            .write(write)
            .pipe(
              Effect.onExit(() => Effect.sync(() => seen.push({ name: write.name, attributes: write.attributes }))),
            ),
      });
    }),
  );

/** A memory host that starts as `host`, with the recorder over its `Writer`. */
const recorded = (host: MemoryHost.Host, seen: Array<Recorded>) => {
  const memory = MemoryHost.layer(host, withMost(1000));

  return Layer.merge(memory, recording(seen).pipe(Layer.provide(memory)));
};

// F3. Plant: put `[run]()` back on `Write`; add a public `get effect()` that gives the write's effect; keep the effect in a public field.
it.effect.prop(
  "F3 a write gives a program nothing to carry it out with: its own keys are name and attributes, its prototype's constructor and answered with no symbol, answered gives no Effect, no key gives one, and its constructor is Write",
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
        expect(labels(write), `${label}: and its prototype's are constructor and answered, with no symbol`).toEqual([
          "answered",
          "attributes",
          "constructor",
          "name",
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
        }).pipe(Effect.provide(recorded(seeded(commitWorlds.seed), seen)));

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
        }).pipe(Effect.provide(recorded(commentHost(commentWorlds.seed), seen)));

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
