import { expect, it } from "@effect/vitest";
import { Effect, Option, Redacted, Result } from "effect";

import { changeScene, changeWorld } from "./ChangeRequest.test-support.ts";
import * as ChangeRequest from "./ChangeRequest.ts";
import { readChange } from "./ChangeRequestTest.test-support.ts";
import { SEED, withMost } from "./CodeHost.test-support.ts";
import { HostRefused, HostUnavailable, HostUnreadable } from "./Errors.ts";
import { ChangeRequests } from "./index.ts";
import { changeHost } from "./MemoryChangeRequests.test-support.ts";
import * as MemoryHost from "./MemoryHost.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

it.effect.prop(
  "CR1-memory open allocates after the largest change request in the target repository",
  { drawn: changeScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = changeWorld(drawn);
      const [ask] = world.asks;
      const higher = new ChangeRequest.Open({
        ...world.remote,
        id: new ChangeRequest.ChangeRequestId({
          repository: world.other,
          number: ChangeRequest.ChangeNumber.make(world.issue.number + 1),
        }),
      });
      for (const prior of [[], [world.closed, world.merged]] as const) {
        const host = changeHost({
          branches: world.branches,
          changeRequests: [...prior, higher],
          issues: [world.issue],
          author: world.author.account,
        });
        const opened = yield* ChangeRequests.open(world.repository, ask).pipe(
          Effect.provide(MemoryHost.layer(host, withMost(1000))),
        );
        expect(opened.id.number).toBe(prior.length === 0 ? 1 : world.merged.id.number + 1);
      }
      const last = new ChangeRequest.Closed({
        ...world.closed,
        id: new ChangeRequest.ChangeRequestId({
          repository: world.repository,
          number: ChangeRequest.ChangeNumber.make(Number.MAX_SAFE_INTEGER),
        }),
      });
      const exhausted = changeHost({
        branches: world.branches,
        changeRequests: [last],
        issues: [],
        author: world.author.account,
      });
      yield* Effect.gen(function* () {
        const result = yield* Effect.result(ChangeRequests.open(world.repository, ask));
        expect(Result.getFailure(result)).toMatchObject({
          value: { _tag: "HostRefused", reason: "denied" },
        });
        expect(yield* MemoryHost.get).toBe(exhausted);
      }).pipe(Effect.provide(MemoryHost.layer(exhausted, withMost(1000))));
    }),
  RUNS,
);

it.effect.prop(
  "CR5-memory legacy unreadable trouble refuses before either write and preserves its cause",
  { drawn: changeScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = changeWorld(drawn);
      const [ask] = world.asks;
      const cause = Redacted.make(world.marker);
      const error = new HostUnreadable({ cause });
      let host = changeHost({
        branches: world.branches,
        changeRequests: [world.open],
        issues: [],
        author: world.author.account,
      });
      host = MemoryHost.trouble(MemoryHost.trouble(host, "open", error), "close", error);
      yield* Effect.gen(function* () {
        const results = [
          yield* Effect.result(ChangeRequests.open(world.repository, ask)),
          yield* Effect.result(ChangeRequests.close(world.open.id)),
        ];
        for (const result of results) {
          const refusal = result._tag === "Failure" ? result.failure : undefined;
          expect(refusal).toMatchObject({ _tag: "HostRefused", reason: "denied" });
          if (refusal?._tag === "HostRefused") expect(refusal.cause).toBe(cause);
          expect(yield* MemoryHost.get).toBe(host);
        }
      }).pipe(Effect.provide(MemoryHost.layer(host, withMost(1000))));
    }),
  RUNS,
);

it.effect.prop(
  "CR5-memory closing an already Closed request under each close trouble fails with that trouble and leaves the host as it was",
  { drawn: changeScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = changeWorld(drawn);
      const troubles: ReadonlyArray<readonly [MemoryHost.Trouble, string]> = [
        [new MemoryHost.Unclear({ applies: false }), "WriteMayHaveApplied"],
        [new MemoryHost.Unclear({ applies: true }), "WriteMayHaveApplied"],
        [new HostUnavailable({}), "HostUnavailable"],
        [new HostRefused({ reason: "denied" }), "HostRefused"],
      ];
      for (const [trouble, tag] of troubles) {
        const host = MemoryHost.trouble(
          changeHost({
            branches: world.branches,
            changeRequests: [world.closed],
            issues: [],
            author: world.author.account,
          }),
          "close",
          trouble,
        );
        yield* Effect.gen(function* () {
          const result = yield* Effect.result(ChangeRequests.close(world.closed.id));
          expect(Result.getFailure(result)).toMatchObject({ value: { _tag: tag } });
          expect(yield* MemoryHost.get).toBe(host);
        }).pipe(Effect.provide(MemoryHost.layer(host, withMost(1000))));
      }
    }),
  RUNS,
);

it.effect.prop(
  "CR6 mark merged updates just the live id and keeps the supplied commit",
  { drawn: changeScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = changeWorld(drawn);
      yield* Effect.gen(function* () {
        for (const each of [world.draft, world.open]) {
          yield* MemoryHost.markMerged(each.id, world.mergedAs);
          expect(yield* readChange(each.id)).toEqual(
            Option.some(
              new ChangeRequest.Merged({ ...each, _tag: "Merged", mergedAs: world.mergedAs }),
            ),
          );
          const close = yield* Effect.result(ChangeRequests.close(each.id));
          expect(Result.getFailure(close)).toMatchObject({ value: { _tag: "ChangeRequestEnded" } });
        }
        for (const [id, reason] of [
          [world.merged.id, "ended"],
          [world.closed.id, "ended"],
          [world.missing, "not held"],
        ] as const) {
          const before = yield* MemoryHost.get;
          const result = yield* Effect.result(MemoryHost.markMerged(id, world.baseCommit));
          expect(Result.getFailure(result)).toEqual(
            Option.some(new MemoryHost.BadHost({ reason })),
          );
          expect(yield* MemoryHost.get).toBe(before);
        }
        expect(yield* readChange(world.remote.id)).toEqual(Option.some(world.remote));
      }).pipe(
        Effect.provide(
          MemoryHost.layer(
            changeHost({
              branches: [],
              changeRequests: world.listed,
              issues: [world.issue],
              author: world.author.account,
            }),
            withMost(1000),
          ),
        ),
      );
    }),
  RUNS,
);
