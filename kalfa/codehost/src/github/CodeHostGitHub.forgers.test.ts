// F2 and F6: forgers over GitHub. F2 forges the host's services, and F6 holds that a writer writes only to its own host, each on
// `layer` and on `granted`. They run in memory on every pull request, on `@kalfa/github/test`'s fake. H1 to H8 and K4 are in
// `CodeHostGitHub.test.ts`, J1 to J4 in `CodeHostGitHub.comments.test.ts`.
import { expect, it } from "@effect/vitest";
import { DateTime, Effect, Exit, Option } from "effect";

import { SEED } from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import {
  COMMENT_REACHED,
  commentScene,
  commentWorld,
  reachedComments,
} from "../Comment.test-support.ts";
import {
  COMMIT_REACHED,
  commitScene,
  commitWorld,
  reachedCommits,
} from "../HostCommit.test-support.ts";
import * as MemoryHost from "../MemoryHost.ts";
import {
  commentHost,
  contextKeys,
  forge,
  labels,
  probe,
  type Recorded,
  recordedMemory,
  seeded,
} from "../Write.test-support.ts";
import * as Write from "../Write.ts";
import {
  type Fresh,
  freshComments,
  freshCommits,
  gitHubApp,
  gitHubCommitApp,
  holdsLogin,
  HOSTS,
  posts,
} from "./Apps.test-support.ts";
import { PostAComment, recorded, sent } from "./CodeHostGitHub.test-support.ts";
import { anyTarget } from "./CommentSteps.test-support.ts";
import { held, seededData, stepOf } from "./GitData.test-support.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

// F2. Plant: give `/github`'s comment writer a public field that holds its adapter function; let a writer take a bare ask where a write
// goes; give the commit writer a public field that holds `Commit.commit`; add the grant to `granted`'s context; let the grant miss
// `comment`.
for (const host of HOSTS) {
  it.effect.prop(
    `F2 over ${host.label}: a forger over GitHub: a service declared by hand under the comment writer's or the commit writer's key, and every value the host adds found with no key, reach the very value the package's key finds, no old adapter or Writer key holds a value, calling every key of each, statics included, with a drawn target and text or a drawn host commit and its parts posts nothing and sends no request to a git route, and each writer holds only write`,
    { comments: commentScene, commits: commitScene },
    ({ comments, commits }) =>
      Effect.gen(function* () {
        const world = commentWorld(comments);
        const commitWorlds = commitWorld(commits);
        expect(reachedComments(world), "the generator reaches every class").toBe(COMMENT_REACHED);
        expect(reachedCommits(commitWorlds), "the commit generator reaches every class").toBe(
          COMMIT_REACHED,
        );

        // One subject per repository the probes write to, since one grant opens one repository; each with what its writes need.
        const subjects = [
          {
            repository: world.here,
            needs: ["read", "comment"] as const,
            named: world.held.map((target) => target.on.id.repository),
            args: world.held.flatMap((target) => [
              [{ on: target.on, text: world.line }],
              [target.on, world.line],
            ]),
          },
          {
            repository: commitWorlds.repository,
            needs: ["push"] as const,
            named: commitWorlds.commits.map(({ ask }) => ask.repository),
            args: commitWorlds.commits.flatMap(({ ask }) => [
              [ask],
              [ask.repository, ask.on, ask.changes, ask.message],
            ]),
          },
        ];

        for (const subject of subjects) {
          const { layer, grant } = yield* host.on(subject.repository);
          const now = yield* DateTime.now;

          // (r) first: every probe names the subject's repository, and a grant opens what its writes need there now, so "posts
          // nothing" below is not a pass for a refused guard.
          expect(new Set(subject.named), "every probe names the subject's repository").toEqual(
            new Set([subject.repository]),
          );
          expect(
            Option.match(grant, {
              onNone: () => true,
              onSome: (each) =>
                subject.needs.every((action) => each.opens(subject.repository, action, now)),
            }),
            "the grant opens every action the probed writes need, on their repository, now",
          ).toBe(true);

          const seen = yield* Effect.gen(function* () {
            const before = yield* contextKeys;
            const forged = yield* Effect.gen(function* () {
              const found = yield* forge(before);
              const values = [
                Option.getOrUndefined(found.comments),
                Option.getOrUndefined(found.commits),
                ...found.added.map(([, each]) => each),
              ];

              for (const value of values) {
                for (const args of subject.args) {
                  yield* probe(value, args);
                }
              }

              return found;
            }).pipe(Effect.provide(layer));

            return { forged, sent: yield* sent };
          }).pipe(Effect.provide(recorded(anyTarget(1))));

          expect(Option.isSome(seen.forged.comments), "the forge reaches the comment writer").toBe(
            true,
          );
          expect(
            Option.getOrUndefined(seen.forged.comments),
            "the very value the package's key finds",
          ).toBe(Option.getOrUndefined(seen.forged.ownComments));
          expect(Option.isSome(seen.forged.commits), "the forge reaches the commit writer").toBe(
            true,
          );
          expect(
            Option.getOrUndefined(seen.forged.commits),
            "the very value the package's key finds",
          ).toBe(Option.getOrUndefined(seen.forged.ownCommits));
          expect(seen.forged.old, "no old adapter or Writer key holds a value").toEqual([]);
          expect(
            seen.forged.added.map(([key]) => key).toSorted(),
            "with no key, the forge finds every service the host gives, and no other",
          ).toEqual(
            [
              CodeHost.CodeHost.key,
              CodeHost.CommentWriter.key,
              CodeHost.CommitWriter.key,
              CodeHost.OpenWriter.key,
              CodeHost.CloseWriter.key,
              CodeHost.CloseNoteWriter.key,
              CodeHost.PostCheckWriter.key,
            ].toSorted(),
          );

          expect(
            seen.sent.filter(
              ({ route, method }) =>
                route === PostAComment.route ||
                route.includes("/git/") ||
                (method !== "GET" && (route.includes("/pulls") || route.includes("/check-runs"))),
            ),
            "calling every key of every forged value sends no write or git request",
          ).toEqual([]);

          for (const [key, value] of seen.forged.added.filter(
            ([each]) => each !== CodeHost.CodeHost.key,
          )) {
            expect(labels(value), `${key} holds write and nothing else`).toEqual(["write"]);
          }
        }
      }),
    RUNS,
  );
}

/** F6 over memory: each fresh host's writer writes inside an app over `host`, and then the app's own writer does. */
const overMemory = <K extends Write.Name>(
  label: string,
  host: MemoryHost.Host,
  freshes: ReadonlyArray<Fresh<K>>,
  own: Effect.Effect<Write.Writer<K>, never, CodeHost.CommitWriter | CodeHost.CommentWriter>,
  write: Write.Write<K>,
) =>
  Effect.gen(function* () {
    for (const fresh of freshes) {
      const place = `${label}, ${fresh.label}`;
      const seen: Array<Recorded> = [];

      const out = yield* Effect.gen(function* () {
        const start = yield* MemoryHost.get;
        const forged = yield* fresh.write(write);
        const after = yield* MemoryHost.get;
        const recordedForged = seen.length;
        const writer = yield* own;
        const mine = yield* Effect.exit(writer.write(write));

        return { start, forged, after, recordedForged, mine, end: yield* MemoryHost.get };
      }).pipe(Effect.provide(recordedMemory(host, seen)));

      // (r): a forger over GitHub writes on its own fake, so the next line is not a pass for a write that never left.
      expect(
        !fresh.own || Exit.isSuccess(out.forged),
        `${place}: the forger's write succeeds on its own host`,
      ).toBe(true);
      expect(out.after, `${place}: the forger's write changes nothing of the app's host`).toBe(
        out.start,
      );
      expect(out.recordedForged, `${place}: and the app's recorder sees nothing`).toBe(0);
      // (r): the very write through the app's own writer does reach the app's host, so the first line is not a pass for writing nothing.
      expect(Exit.isSuccess(out.mine), `${place}: the app's own writer writes it`).toBe(true);
      expect(out.end, `${place}: on the app's host`).not.toBe(out.start);
      expect(seen.length, `${place}: and the recorder sees it once`).toBe(1);
    }
  });

// F6. Plant: let every memory writer write to one host shared by all layers; let a writer take its adapter from the caller's context; let
// a GitHub writer take its `GitHub` from the caller's context; let `granted` send with the caller's `GitHub`. And over `granted`: (P3) let
// `gitDataHost` build `layer` whatever host it is given; (P4) the same in `gitHubApp`; (P5) let `sendWith` leave a `Login` request as it is.
for (const host of HOSTS) {
  it.effect.prop(
    `F6 over ${host.label}: a writer carries a write only to its own host: a forger who builds a fresh memory host or a fresh ${host.label} host and writes with its writer inside the app's context, over memory or over GitHub, comments or commits, writes on its own host and changes nothing of the app's host, the app's recorder sees nothing, while the app's own writer still writes there, once, each request going with the host's login`,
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

        // The forger's hosts and the app's are made apart, each for the repository its writes name.
        const commitFreshes = freshCommits(
          commitWorlds.seed,
          (yield* host.on(commitWorlds.repository)).layer,
        );
        const commentFreshes = freshComments((yield* host.on(commentWorlds.here)).layer);
        const commitApp = yield* host.on(commitWorlds.repository);
        const commentApp = yield* host.on(commentWorlds.here);

        for (const each of commitWorlds.commits) {
          yield* overMemory(
            `memory, commit ${each.label}`,
            seeded(commitWorlds.seed),
            commitFreshes,
            CodeHost.CommitWriter.use(Effect.succeed),
            Write.Write.commit(each.ask),
          );
        }

        for (const target of commentWorlds.held) {
          yield* overMemory(
            `memory, comment ${target.label}`,
            commentHost(commentWorlds.seed),
            commentFreshes,
            CodeHost.CommentWriter.use(Effect.succeed),
            Write.Write.comment(target.on, commentWorlds.line),
          );
        }

        for (const target of commentWorlds.held) {
          for (const fresh of commentFreshes) {
            const place = `GitHub, comment ${target.label}, ${fresh.label}`;
            const seen: Array<Recorded> = [];
            const write = Write.Write.comment(target.on, commentWorlds.line);

            const out = yield* Effect.gen(function* () {
              const inner = yield* Effect.gen(function* () {
                const forged = yield* fresh.write(write);
                const forgedPosts = yield* posts;
                const recordedForged = seen.length;
                const writer = yield* CodeHost.CommentWriter;
                const mine = yield* Effect.exit(writer.write(write));

                return { forged, forgedPosts, recordedForged, mine };
              }).pipe(Effect.provide(gitHubApp(seen, commentApp.layer)));

              return { ...inner, after: yield* posts, requests: yield* sent };
            }).pipe(Effect.provide(recorded(anyTarget(1))));

            expect(
              !fresh.own || Exit.isSuccess(out.forged),
              `${place}: the forger's write succeeds on its own host`,
            ).toBe(true);
            expect(
              out.forgedPosts,
              `${place}: the forger's write posts nothing on the app's GitHub`,
            ).toBe(0);
            expect(out.recordedForged, `${place}: and the app's recorder sees nothing`).toBe(0);
            // (r): the very write through the app's own writer does post, so the first line is not a pass for posting nothing.
            expect(Exit.isSuccess(out.mine), `${place}: the app's own writer posts it`).toBe(true);
            expect(out.after, `${place}: on the app's GitHub, once`).toBe(1);
            expect(seen.length, `${place}: and the recorder sees it once`).toBe(1);
            holdsLogin(place, commentApp.grant, out.requests);
          }
        }

        for (const each of commitWorlds.commits) {
          for (const fresh of commitFreshes) {
            const place = `GitHub, commit ${each.label}, ${fresh.label}`;
            const seen: Array<Recorded> = [];
            const write = Write.Write.commit(each.ask);

            const out = yield* Effect.gen(function* () {
              const forged = yield* fresh.write(write);
              const forgedSent = (yield* held).sent.length;
              const recordedForged = seen.length;
              const writer = yield* CodeHost.CommitWriter;
              const mine = yield* Effect.exit(writer.write(write));
              const requests = (yield* held).sent;

              return { forged, forgedSent, recordedForged, mine, requests };
            }).pipe(
              Effect.provide(gitHubCommitApp(seededData(commitWorlds.seed), seen, commitApp.layer)),
            );

            expect(
              !fresh.own || Exit.isSuccess(out.forged),
              `${place}: the forger's write succeeds on its own host`,
            ).toBe(true);
            expect(
              out.forgedSent,
              `${place}: the forger's write sends nothing to the app's GitHub`,
            ).toBe(0);
            expect(out.recordedForged, `${place}: and the app's recorder sees nothing`).toBe(0);
            // (r): the very write through the app's own writer does commit, so the first line is not a pass for writing nothing.
            expect(
              Exit.isSuccess(out.mine),
              `${place}: the app's own writer makes the commit`,
            ).toBe(true);
            expect(
              out.requests
                .map((request) => stepOf(request))
                .filter((step) => step === "postCommit" || step === "patch" || step === "postRef"),
              `${place}: on the app's GitHub, once`,
            ).toEqual(["postCommit", each.ask.on._tag === "OnBranch" ? "patch" : "postRef"]);
            expect(seen.length, `${place}: and the recorder sees it once`).toBe(1);
            holdsLogin(place, commitApp.grant, out.requests);
          }
        }
      }),
    RUNS,
  );
}
