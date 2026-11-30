// F10, the GitHub half of F9: the writers `/github` gives, over `layer` and over `granted`, are frozen. F9's six moves
// (`Moves.test-support.ts`) run on each host's commit writer and comment writer, and the write after each move still reaches GitHub. It runs
// in memory on every pull request, on `@kalfa/github/test`'s fake and the package's fake Git Data API.
import { expect, it } from "@effect/vitest";
import { Effect, Exit, Layer, Schema } from "effect";
import { SEED } from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import { COMMENT_REACHED, commentScene, commentWorld, reachedComments } from "../Comment.test-support.ts";
import * as Comment from "../Comment.ts";
import { COMMIT_REACHED, commitScene, commitWorld, reachedCommits } from "../HostCommit.test-support.ts";
import { MOVES, tampered } from "../Moves.test-support.ts";
import * as Write from "../Write.ts";
import { HOSTS, posts } from "./Apps.test-support.ts";
import { recorded } from "./CodeHostGitHub.test-support.ts";
import { anyTarget } from "./CommentSteps.test-support.ts";
import { gitData, held, seededData, stepOf } from "./GitData.test-support.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

// F10. Plant: at `hosting`'s commit writer hand out `{ ...writerOf("commit", ...) }`; the same at its comment writer; hand out the spread
// copy only when there is a grant; `Object.seal` in place of `Object.freeze` in `writerOf`; hand out an unfrozen wrapper
// `{ write: (w) => inner.write(w) }`; hand out a frozen stub that answers and sends nothing.
for (const host of HOSTS) {
  it.effect.prop(
    `F10 over ${host.label}, F9 over GitHub: the commit writer and the comment writer are frozen: each move a program could make on one is refused and leaves every key, its value and its prototype as they were, and the write after it still reaches GitHub, once`,
    { commits: commitScene, comments: commentScene },
    ({ commits, comments }) =>
      Effect.gen(function* () {
        const commitWorlds = commitWorld(commits);
        const commentWorlds = commentWorld(comments);
        expect(reachedCommits(commitWorlds), "the commit generator reaches every class").toBe(COMMIT_REACHED);
        expect(reachedComments(commentWorlds), "the comment generator reaches every class").toBe(COMMENT_REACHED);

        const commitHost = (yield* host.on(commitWorlds.repository)).layer;
        const commentHost = (yield* host.on(commentWorlds.here)).layer;

        // A forger's writers answer as a host would, and ask the host nothing.
        const forgedCommits = { write: () => Effect.succeed(commitWorlds.c0) };
        const forgedComments = {
          write: () =>
            Effect.succeed(
              new Comment.Comment({
                id: Schema.decodeSync(Comment.CommentId)(comments.id),
                link: Schema.decodeSync(Comment.Link)(
                  `https://host.invalid/${commentWorlds.here}/issues/1#c-${comments.id}`,
                ),
              }),
            ),
        };

        // One drawn ask and one drawn target per move, chosen by the move: over the runs, every drawn class meets every move.
        for (const [i, move] of MOVES.entries()) {
          const each = commitWorlds.commits[i % commitWorlds.commits.length];
          const target = commentWorlds.held[i % commentWorlds.held.length];

          if (each === undefined || target === undefined) {
            return yield* Effect.die("the generators draw at least one commit and one target");
          }

          // (o6) the host's commit writer, over a fake Git Data API that holds the seed, fresh for this move.
          yield* Effect.gen(function* () {
            const writer = yield* CodeHost.CommitWriter;
            const place = `(o6) ${host.label} commit writer, ${each.label}`;

            yield* tampered(
              place,
              writer,
              forgedCommits,
              move,
              Effect.gen(function* () {
                const made = yield* Effect.exit(writer.write(Write.Write.commit(each.ask)));
                const steps = (yield* held).sent.map((request) => stepOf(request));

                expect(Exit.isSuccess(made), `${place}, ${move.label}: the write after it makes the commit`).toBe(true);
                expect(
                  steps.filter((step) => step === "postCommit" || step === "patch" || step === "postRef"),
                  `${place}, ${move.label}: on GitHub, once`,
                ).toEqual(["postCommit", each.ask.on._tag === "OnBranch" ? "patch" : "postRef"]);
              }),
            );
          }).pipe(Effect.provide(commitHost.pipe(Layer.provideMerge(gitData(seededData(commitWorlds.seed))))));

          // (o7) the host's comment writer, over a fake that answers every target, fresh for this move.
          yield* Effect.gen(function* () {
            const writer = yield* CodeHost.CommentWriter;
            const place = `(o7) ${host.label} comment writer, ${target.label}`;

            yield* tampered(
              place,
              writer,
              forgedComments,
              move,
              Effect.gen(function* () {
                const made = yield* writer.write(Write.Write.comment(target.on, commentWorlds.line));

                expect(yield* posts, `${place}, ${move.label}: the write after it posts once`).toBe(1);
                expect(made.link, `${place}, ${move.label}: and its answer links the target`).toContain(
                  `/issues/${target.on.id.number}#`,
                );
              }),
            );
          }).pipe(Effect.provide(commentHost.pipe(Layer.provideMerge(recorded(anyTarget(1))))));
        }
      }),
    RUNS,
  );
}
