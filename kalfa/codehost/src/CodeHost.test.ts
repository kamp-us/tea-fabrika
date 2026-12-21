// G1 to G4: the guards of the core, on stand-in adapters. Whatever adapter fills `Reads`, `get` checks the answer is about the ask and counts a list
// itself (G1, G2); whatever adapter function a kind of write has, a layer's writer of that kind (`writerOf`) hands it each write once and gives its answer unchanged (G3 for a
// host commit, G4 for a comment). They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import { Effect, Option, Predicate, Result, Schema } from "effect";

import * as ChangeRequest from "./ChangeRequest.ts";
import {
  byNumber,
  type Handed,
  listing,
  longReads,
  lying,
  modelList,
  plain,
  REACHED,
  reached,
  scene,
  polled,
  SEED,
  withMost,
  traced,
  truthfulReads,
  worldFrom,
} from "./CodeHost.test-support.ts";
import * as CodeHost from "./CodeHost.ts";
import {
  COMMENT_REACHED,
  type CommentCalls,
  commentScene,
  commentWorld,
  countingComments,
  reachedComments,
  targetKey,
} from "./Comment.test-support.ts";
import * as Comment from "./Comment.ts";
import {
  HostUnavailable,
  HostUnreadable,
  type ReadError,
  type WriteError,
  WriteMayHaveApplied,
} from "./Errors.ts";
import {
  type Calls,
  COMMIT_REACHED,
  commitScene,
  commitWorld,
  countingCommits,
  reachedCommits,
} from "./HostCommit.test-support.ts";
import type * as HostCommit from "./HostCommit.ts";
import { writerOf } from "./internal/write.ts";
import * as Read from "./Read.ts";
import * as Write from "./Write.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

// G1. Plant: delete the id check in `Read.changeRequest` (m); delete the repository check in `Read.changeRequests` (n); delete the filter check in
// `Read.changeRequests` (o).
it.effect.prop(
  "G1 the answer is about the ask: on a stand-in adapter, an answer for another id fails HostUnreadable, and so does a list item of another repository or one the filter does not pass",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = worldFrom(drawn);
      expect(reached(world), "the generator reaches every class").toBe(REACHED);

      const [asked] = world.held
        .filter((each) => each.id.repository === world.repository)
        .toSorted(byNumber);

      const next = world.held.find(
        (each) => each.id.repository === world.repository && each.id.number === drawn.number + 1,
      );

      const there = world.held.find(
        (each) => each.id.repository === world.other && each.id.number === drawn.number,
      );

      if (asked === undefined || next === undefined || there === undefined) {
        return yield* Effect.die("the world holds the change requests the stand-ins answer with");
      }

      const open = new ChangeRequest.Filter({ states: ["Open"] });
      const here = new ChangeRequest.Filter({ source: asked.source });
      const all = new ChangeRequest.Filter({});

      // A limit far above any list here, so a list is never too long and only the guard under test can refuse it.
      const host = (reads: Read.Reads) => CodeHost.make(reads, withMost(1000), polled);

      /** An honest adapter's answer, and then three lies for each of the ones a stand-in can tell. */
      const cases: ReadonlyArray<{
        readonly place: string;
        readonly lie: boolean;
        readonly run: Effect.Effect<unknown, ReadError>;
      }> = [
        {
          place: "an answer for another number (m)",
          lie: true,
          run: host(
            lying(world.held, { changeRequest: () => Effect.succeed(Option.some(next)) }),
          ).get(Read.Read.changeRequest(asked.id)),
        },
        {
          place: "an answer for another repository's change request of the same number (m)",
          lie: true,
          run: host(
            lying(world.held, { changeRequest: () => Effect.succeed(Option.some(there)) }),
          ).get(Read.Read.changeRequest(asked.id)),
        },
        {
          place: "a list item of another repository (n)",
          lie: true,
          run: host(
            lying(world.held, {
              changeRequests: (repository, filter) =>
                Effect.succeed([...modelList(world.held, repository, filter), there]),
            }),
          ).get(Read.Read.changeRequests(world.repository, all)),
        },
        {
          place: "a list item the states filter does not pass (o)",
          lie: true,
          run: host(
            lying(world.held, {
              changeRequests: (repository) =>
                Effect.succeed(modelList(world.held, repository, all)),
            }),
          ).get(Read.Read.changeRequests(world.repository, open)),
        },
        {
          place: "a list item the source filter does not pass (o)",
          lie: true,
          run: host(
            lying(world.held, {
              changeRequests: (repository) =>
                Effect.succeed(modelList(world.held, repository, all)),
            }),
          ).get(Read.Read.changeRequests(world.repository, here)),
        },
        {
          place: "an honest answer of one",
          lie: false,
          run: host(truthfulReads(world.held)).get(Read.Read.changeRequest(asked.id)),
        },
        {
          place: "an honest list",
          lie: false,
          run: host(truthfulReads(world.held)).get(
            Read.Read.changeRequests(world.repository, open),
          ),
        },
      ];

      for (const { place, lie, run } of cases) {
        const answer = yield* Effect.result(run);

        if (lie) {
          expect(Result.isFailure(answer), `${place} is refused`).toBe(true);
          expect(
            Result.isFailure(answer) ? answer.failure._tag : undefined,
            `${place}: as an answer that is not about the ask`,
          ).toBe("HostUnreadable");
        } else {
          expect(Result.isSuccess(answer), `${place} is given`).toBe(true);
        }
      }

      expect(
        Result.getOrUndefined(
          yield* Effect.result(
            host(truthfulReads(world.held)).get(Read.Read.changeRequests(world.repository, open)),
          ),
        )?.map(plain),
        "and the honest list is the open ones",
      ).toEqual(modelList(world.held, world.repository, open).map(plain));
    }),
  RUNS,
);

// G2. Plant: delete the length check in `Read.changeRequests` (i); hand the adapter the default 500 and not the settings' most (j).
it.effect.prop(
  "G2 the core counts: a stand-in adapter that answers most and one items or more fails TooMany though it never counts, and the adapter is handed the settings' most",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = worldFrom(drawn);
      const { most } = drawn;

      const asks = [
        { place: "exactly most", count: most, fails: false },
        { place: "most and one", count: most + 1, fails: true },
        { place: "three times most", count: 3 * most, fails: true },
      ] as const;

      for (const { place, count, fails } of asks) {
        const items = listing(world, world.repository, count, drawn.number);
        const handed: Handed = { most: [] };

        const answer = yield* Effect.result(
          CodeHost.make(longReads(items, handed), withMost(most), polled).get(
            Read.Read.changeRequests(world.repository, new ChangeRequest.Filter({})),
          ),
        );

        expect(handed.most, `${place}: the adapter is handed the settings' most`).toEqual([most]);

        if (fails) {
          expect(Result.isFailure(answer), `${place}: too many`).toBe(true);
          expect(
            Result.isFailure(answer) ? answer.failure._tag : undefined,
            `${place}: as TooMany`,
          ).toBe("TooMany");
          expect(
            Result.isFailure(answer) && Predicate.isTagged(answer.failure, "TooMany")
              ? answer.failure.most
              : undefined,
            `${place}: holding most`,
          ).toBe(most);
        } else {
          expect(Result.getOrUndefined(answer)?.map(plain), `${place}: given whole`).toEqual(
            items.toSorted(byNumber).map(plain),
          );
        }
      }

      // A trace of the failing case ended its span: the guard is inside `get`, so a failure is traced too.
      const { spans } = yield* traced(
        Effect.result(
          CodeHost.make(
            longReads(listing(world, world.repository, most + 1, drawn.number), { most: [] }),
            withMost(most),
            polled,
          ).get(Read.Read.changeRequests(world.repository, new ChangeRequest.Filter({}))),
        ),
      );

      expect(
        spans.filter((span) => span.name === "codehost.get").length,
        "one span for the failed read",
      ).toBe(1);
    }),
  RUNS,
);

// G3. Plant: wrap the adapter's call in `Effect.retry`; map `WriteMayHaveApplied` or `HostUnreadable` to `HostUnavailable`; hand the adapter the caller's own ask, not the package's copy.
it.effect.prop(
  "G3 the core writes once: on a stand-in commit service that answers HostUnavailable, HostUnreadable, an id or WriteMayHaveApplied, write hands it the ask exactly once, as its own copy, and gives its answer unchanged",
  { drawn: commitScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = commitWorld(drawn);
      expect(reachedCommits(world), "the generator reaches every class").toBe(COMMIT_REACHED);

      const unavailable = new HostUnavailable({});
      const unreadable = new HostUnreadable({});
      const unclear = new WriteMayHaveApplied({});

      const answers: ReadonlyArray<{
        readonly label: string;
        readonly answer: Effect.Effect<CommitId, HostCommit.Failure | HostUnreadable | WriteError>;
        readonly expected: Result.Result<
          CommitId,
          HostCommit.Failure | HostUnreadable | WriteError
        >;
      }> = [
        {
          label: "HostUnavailable",
          answer: Effect.fail(unavailable),
          expected: Result.fail(unavailable),
        },
        {
          label: "HostUnreadable",
          answer: Effect.fail(unreadable),
          expected: Result.fail(unreadable),
        },
        { label: "an id", answer: Effect.succeed(world.c0), expected: Result.succeed(world.c0) },
        {
          label: "WriteMayHaveApplied",
          answer: Effect.fail(unclear),
          expected: Result.fail(unclear),
        },
      ];

      for (const { label, answer, expected } of answers) {
        const calls: Calls = { asks: [] };
        const adapter = countingCommits(answer, calls);

        const found = yield* Effect.result(
          writerOf("commit", adapter).write(Write.Write.commit(world.asks.a)),
        );

        expect(calls.asks, `${label}: the adapter is handed the ask exactly once`).toEqual([
          world.asks.a,
        ]);
        expect(
          calls.asks[0],
          `${label}: a copy the package owns, not the caller's own value`,
        ).not.toBe(world.asks.a);
        expect(Result.isSuccess(found), `${label}: the same kind of answer`).toBe(
          Result.isSuccess(expected),
        );
        expect(
          Result.isSuccess(found) ? found.success : found.failure,
          `${label}: the answer unchanged, the very value`,
        ).toBe(Result.isSuccess(expected) ? expected.success : expected.failure);
      }
    }),
  RUNS,
);

// G4. Plant: wrap the adapter's call in `Effect.retry`; tap `answered` before the answer, so a failure carries a comment id; hand the adapter the caller's own target.
it.effect.prop(
  "G4 the core comments once: on a stand-in comment service that answers a comment, HostUnavailable, WriteMayHaveApplied or HostUnreadable, write hands it the asked target, as its own copy, and the very text exactly once, gives its answer unchanged, and writes the comment's id and link on the span only on success",
  { drawn: commentScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = commentWorld(drawn);
      expect(reachedComments(world), "the generator reaches every class").toBe(COMMENT_REACHED);

      const [text] = world.texts;

      if (text === undefined) {
        return yield* Effect.die("the world holds texts");
      }

      const posted = new Comment.Posted({
        id: Schema.decodeSync(Comment.CommentId)(drawn.id),
        link: Schema.decodeSync(Comment.Link)(
          `https://host.invalid/${world.here}/issues/1#c-${drawn.id}`,
        ),
      });

      const answers: ReadonlyArray<{
        readonly label: string;
        readonly answer: Result.Result<Comment.Posted, HostUnreadable | WriteError>;
      }> = [
        { label: "a comment", answer: Result.succeed(posted) },
        { label: "HostUnavailable", answer: Result.fail(new HostUnavailable({})) },
        { label: "WriteMayHaveApplied", answer: Result.fail(new WriteMayHaveApplied({})) },
        { label: "HostUnreadable", answer: Result.fail(new HostUnreadable({})) },
      ];

      for (const target of [...world.targets.a, world.targets.b]) {
        for (const { label, answer } of answers) {
          const place = `${target.label}, ${label}`;
          const calls: CommentCalls = { asks: [] };
          const adapter = countingComments(Effect.fromResult(answer), calls);

          const { answer: found, spans } = yield* traced(
            Effect.result(
              writerOf("comment", adapter).write(Write.Write.comment(target.on, text.text)),
            ),
          );

          expect(
            calls.asks.length,
            `${place}: the service is handed the comment exactly once`,
          ).toBe(1);
          expect(calls.asks[0]?.on, `${place}: the asked target`).toEqual(target.on);
          expect(
            calls.asks[0]?.on,
            `${place}: as a copy the package owns, not the caller's own value`,
          ).not.toBe(target.on);
          expect(calls.asks[0]?.text, `${place}: the very text`).toBe(text.text);
          expect(targetKey(calls.asks[0]?.on ?? target.on), `${place}: of the asked kind`).toBe(
            targetKey(target.on),
          );
          expect(Result.isSuccess(found), `${place}: the same kind of answer`).toBe(
            Result.isSuccess(answer),
          );
          expect(
            Result.isSuccess(found) ? found.success : found.failure,
            `${place}: the answer unchanged, the very value`,
          ).toBe(Result.isSuccess(answer) ? answer.success : answer.failure);

          const named = spans.filter((span) => span.name === "codehost.comment");
          expect(named.length, `${place}: one span codehost.comment`).toBe(1);

          const attributes = Object.fromEntries(named[0]?.attributes ?? []);

          expect(
            [attributes["kalfa.codehost.comment.id"], attributes["kalfa.codehost.comment.link"]],
            `${place}: the comment's id and link only on success`,
          ).toEqual(Result.isSuccess(answer) ? [posted.id, posted.link] : [undefined, undefined]);
        }
      }
    }),
  RUNS,
);
