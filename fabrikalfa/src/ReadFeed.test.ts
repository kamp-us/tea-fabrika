import { expect, it } from "@effect/vitest";
import { RemoteLedger } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Layer, Stream } from "effect";
import * as Fixture from "./feed.test-support.ts";
import * as Law from "./laws.test-support.ts";
import * as ReadFeed from "./ReadFeed.ts";

const { shared, variable, other, entry, comment, decision, finished, fields, target, privateMark, repository, link } =
  Fixture;
const reads = (entries: ReadonlyArray<ReturnType<typeof entry>>) => {
  const calls: Array<readonly [string, number]> = [];
  const ledger = Layer.mock(RemoteLedger, {
    read: (stream, after) => {
      calls.push([stream, after]);
      return Stream.fromIterable(entries.filter((item) => item.stream === stream && item.revision > after));
    },
  });
  return { calls, run: ReadFeed.read.pipe(Effect.provide(ledger)) };
};

it.effect.prop(
  "F4: ReadFeed reads both streams from zero and returns every outcome once in descending time and position",
  {
    offset: Law.pick([0, 10, 50, 100]),
    order: Arbitrary.array(Law.pick([0, 1, 2, 3]), { minLength: 13, maxLength: 13 }),
  },
  ({ offset, order }) =>
    Effect.gen(function* () {
      const grant = { ...fields, for: { repository, actions: ["read"] } };
      const failure = (reason: string) => ({ _tag: "Failed", why: { reason } });
      const entries = [
        entry(offset + 1, shared, { ...decision, result: "allowed" }),
        entry(offset + 2, shared, {
          ...grant,
          _tag: "Granted",
          given: {
            repository,
            account: { id: 1, name: "synthetic" },
            gives: ["read"],
            actions: ["read"],
            expires: fields.at,
            secret: privateMark,
          },
        }),
        entry(offset + 3, shared, { ...grant, _tag: "GrantFailed", why: { reason: "host_unavailable" } }),
        entry(offset + 4, shared, { ...comment, result: failure("host_unavailable") }),
        entry(offset + 5, shared, { ...comment, result: failure("write_may_have_applied") }),
        entry(offset + 6, variable, {
          ...target,
          _tag: "VariableWriteStarted",
          old: { _tag: "Missing" },
          next: "a".repeat(64),
        }),
        entry(offset + 7, variable, { ...finished, result: "unknown" }),
        entry(offset + 8, variable, { ...finished, result: "failed" }),
        entry(offset + 9, variable, { ...finished, result: "unchanged" }),
        entry(offset + 10, variable, finished),
        entry(offset + 11, shared, { ...comment, extra: privateMark }),
        entry(offset + 12, variable, {
          ...target,
          _tag: "VariableWriteResolved",
          blocked: "c".repeat(32),
          observed: { _tag: "Missing" },
          at: "2026-11-29T00:00:00.000Z",
        }),
        entry(offset + 13, shared, { ...decision, at: "2026-11-28T00:00:00.000Z" }),
      ];
      const ordered = entries
        .map((item, index) => ({ item, order: order[index] ?? 0 }))
        .toSorted((a, b) => a.order - b.order)
        .map(({ item }) => item);
      const test = reads([...ordered, entry(200, other, { unexpected: privateMark })]);
      expect(yield* test.run).toStrictEqual({
        rows: [
          { action: "issue comment", outcome: "posted", link },
          { action: "repository variable write", outcome: "written" },
          { action: "repository variable write", outcome: "unchanged" },
          { action: "repository variable write", outcome: "failed" },
          { action: "repository variable write", outcome: "unknown" },
          { action: "repository variable write", outcome: "started" },
          { action: "issue comment", outcome: "unknown" },
          { action: "issue comment", outcome: "failed" },
          { action: "access grant", outcome: "failed" },
          { action: "access grant", outcome: "granted" },
          { action: "permission check", outcome: "allowed" },
          { action: "repository variable write", outcome: "resolved" },
          { action: "permission check", outcome: "refused" },
        ],
      });
      expect(test.calls.toSorted()).toEqual(
        [
          [shared, 0],
          [variable, 0],
        ].toSorted(),
      );
    }),
  { arbitrary: { runs: runsFor({ fast: 12, full: 60 }), seed: 2671 } },
);
