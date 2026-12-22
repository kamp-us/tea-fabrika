// L1 to L4 of the plan for ticket 3803: the bot write gate, run as the Ledger's own admission on a memory ledger. A write start is kept only
// when the grant it rests on allows it, and only when no earlier attempt on its target still holds it; a result is kept only on its own start.
// Every class the plan's Generators section names is drawn in each run. No GitHub: the gate alone.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { DateTime, Effect, Option, Result, type Schema } from "effect";

import {
  type Asked,
  entriesOf,
  gated,
  gatedAfterOld,
  grant,
  put,
  putAlone,
  putOld,
  putPermitted,
  putRequested,
  requestOf,
  scene,
  worldOf,
} from "./bot-write.test-support.ts";
import * as BotWrite from "./BotWrite.ts";
import * as BotWriteGate from "./BotWriteGate.ts";
import * as World from "./grant-world.test-support.ts";
import * as Law from "./laws.test-support.ts";
import { startedId } from "./Record.ts";
import * as Target from "./Target.ts";

const runs = { arbitrary: { runs: runsFor({ fast: 30, full: 200 }), seed: Law.SEED } };

/** An action the operation does not need, so a grant of it alone does not allow the operation. */
const notNeeded = (operation: Target.Operation) =>
  Target.needs[operation] === "push"
    ? (["open", "close", "comment"] as const)
    : (["push"] as const);

/** A path the drawn one is not, for a renamed repository. */
const elsewhere = (path: string) => (path === "o/r" ? "kamp-us/other" : "o/r");

/** The path with every letter in the other case: the same repository to GitHub. */
const swapped = (path: string) =>
  [...path]
    .map((each) => (each === each.toLowerCase() ? each.toUpperCase() : each.toLowerCase()))
    .join("");

// L1. Plant: drop the build comparison (f); skip the stream check (o); skip the build stamp check (f'); skip the grant lookup (b); compare the
// asker loosely (c); compare the repository by path, so a renamed repository is refused and a same-path stranger kept (d); check `actions` for
// any write action (e); drop the expiry check (g).
it.effect.prop(
  "L1 a write start is kept only when every authority step passes, and each refusal is its own reason and keeps nothing: no grant, another asker, another repository id, a grant without the operation's need, another build, no build stamp, an expired grant or the wrong stream; a renamed repository with the same id, and the path in other letters, pass",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = worldOf(drawn);
      const op = drawn.operation;
      const target = world.targetOf(op);
      const stream = Target.streamOf(target);
      const cases: ReadonlyArray<{
        readonly label: string;
        readonly granted?: Parameters<typeof world.granted>[2];
        readonly grantBuild?: string;
        readonly noGrant?: boolean;
        readonly target?: Target.Target;
        readonly stream?: string;
        readonly startBuild?: string | undefined;
        readonly expected: string;
      }> = [
        { label: "(a) control", expected: "kept" },
        { label: "(b) no grant", noGrant: true, expected: "no_grant" },
        { label: "(c) another asker", granted: { asker: world.other }, expected: "other_asker" },
        {
          label: "(d) another repository id",
          granted: { id: drawn.id + 1 },
          expected: "other_repository",
        },
        {
          label: "(d) a grant with no repository id",
          granted: { id: undefined },
          expected: "no_repository_id",
        },
        {
          label: "(d) renamed: the same id under another path",
          target: world.targetOf(op, { typed: elsewhere(drawn.repository) }),
          expected: "kept",
        },
        {
          label: "(d) the same path under another id",
          target: world.targetOf(op, { id: drawn.id + 1 }),
          expected: "other_repository",
        },
        {
          label: "(d) the path in other letters, the same id",
          target: world.targetOf(op, { typed: swapped(drawn.repository) }),
          expected: "kept",
        },
        {
          label: "(e) not the operation's need",
          granted: { actions: notNeeded(op) },
          expected: "not_granted",
        },
        {
          label: "(f) a grant of another build",
          grantBuild: world.otherBuild,
          expected: "other_build",
        },
        { label: "(f') a start with no build stamp", startBuild: undefined, expected: "no_build" },
        {
          label: "(g) a grant that expired before the start",
          granted: { expires: DateTime.subtract(world.started, { seconds: 1 }) },
          expected: "grant_expired",
        },
        {
          label: "(g) a grant that expires at the start",
          granted: { expires: world.started },
          expected: "grant_expired",
        },
        { label: "(o) the wrong stream", stream: `${stream}/x`, expected: "wrong_stream" },
      ];
      for (const each of cases) {
        yield* Effect.gen(function* () {
          const [ask] = world.asks;
          if (each.noGrant !== true) {
            expect(
              yield* grant(world.granted(ask, op, each.granted), each.grantBuild ?? world.build),
            ).toBe("kept");
          }
          const started = world.start(ask, op, each.target ?? target);
          const on = each.stream ?? Target.streamOf(started.target);
          const answer = yield* put(
            started,
            on,
            "startBuild" in each ? each.startBuild : world.build,
          );
          expect(answer, each.label).toBe(each.expected);
          const kept = yield* entriesOf(on);
          expect(
            kept.length,
            `${each.label}: kept ${each.expected === "kept" ? "one" : "nothing"}`,
          ).toBe(each.expected === "kept" ? 1 : 0);
        }).pipe(Effect.provide(gated));
      }
    }),
  runs,
);

// L2. Plant: read only the first page of the target's stream ((h'') kept). Plant: treat a kept `write_may_have_applied` as settled (i); key the stream by the path as typed, so the other letters and the renamed
// path are kept (l); hold by repository instead of target, so another number is refused (k).
it.effect.prop(
  "L2 an unresolved earlier attempt on the same target holds the next start: one with no result, or with a lost reply; one applied or refused holds nothing; neither does a pending attempt on another number or another repository id; the same repository id under another path or letter case is the same target",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = worldOf(drawn);
      const op = drawn.operation;
      const held = Target.heldBy[op].includes(op);
      const cases: ReadonlyArray<{
        readonly label: string;
        readonly earlier: Target.Target;
        readonly known?: "applied" | "refused" | "unknown";
        readonly status: string;
        readonly expected: string;
      }> = [
        {
          label: "(h) no result",
          earlier: world.targetOf(op),
          status: "Pending",
          expected: "target_held",
        },
        {
          label: "(i) a lost reply",
          earlier: world.targetOf(op),
          known: "unknown",
          status: "Unknown",
          expected: "target_held",
        },
        {
          label: "(j) applied",
          earlier: world.targetOf(op),
          known: "applied",
          status: "Applied",
          expected: "kept",
        },
        {
          label: "(j) refused",
          earlier: world.targetOf(op),
          known: "refused",
          status: "NotApplied",
          expected: "kept",
        },
        {
          label: "(k) another number",
          earlier: world.targetOf(op, { number: drawn.number + 1 }),
          status: "Pending",
          expected: "kept",
        },
        {
          label: "(k) another repository id",
          earlier: world.targetOf(op, { id: drawn.id + 1 }),
          status: "Pending",
          expected: "kept",
        },
        {
          label: "(l) the path in other letters",
          earlier: world.targetOf(op, { typed: swapped(drawn.repository) }),
          status: "Pending",
          expected: "target_held",
        },
        {
          label: "(l) the same id under another path",
          earlier: world.targetOf(op, { typed: elsewhere(drawn.repository) }),
          status: "Pending",
          expected: "target_held",
        },
      ];
      for (const each of cases) {
        // Only a pair in `heldBy` holds, only on the same target, and only while the earlier attempt is unresolved. On a branch target the
        // number is no part of the target, so (k)'s other number is the same target there.
        const sameTarget = Target.streamOf(each.earlier) === Target.streamOf(world.targetOf(op));
        const unresolved = each.status === "Pending" || each.status === "Unknown";
        const expected = sameTarget && held && unresolved ? "target_held" : "kept";
        // On a numbered target, an operation that holds itself meets each case as its label says.
        if (held && world.targetOf(op)._tag === "Numbered")
          expect(expected, each.label).toBe(each.expected);
        yield* Effect.gen(function* () {
          const [first, second] = world.asks;
          // The earlier ask's grant is for the repository its target names, so its start is kept wherever it is.
          expect(
            yield* grant(world.granted(first, op, { id: each.earlier.repository.id }), world.build),
          ).toBe("kept");
          expect(yield* grant(world.granted(second, op), world.build)).toBe("kept");
          const earlier = world.start(first, op, each.earlier);
          expect(yield* put(earlier, Target.streamOf(each.earlier), world.build)).toBe("kept");
          if (each.known !== undefined) {
            expect(
              yield* put(
                world.result(first, op, each.known),
                Target.streamOf(each.earlier),
                world.build,
              ),
            ).toBe("kept");
          }
          const statuses = BotWrite.attempts(yield* entriesOf(Target.streamOf(each.earlier)));
          expect(
            Result.map(statuses, (all) => all.map((status) => status._tag)),
            each.label,
          ).toEqual(Result.succeed([each.status]));
          const next = world.start(second, op);
          expect(yield* put(next, Target.streamOf(next.target), world.build), each.label).toBe(
            expected,
          );
        }).pipe(Effect.provide(gated));
      }
      // (h'') Settled attempts on the same target fill more than one page of the stream before the unresolved one: the gate reads every page.
      yield* Effect.gen(function* () {
        const settled = world.pool.slice(0, 3);
        const [unresolved, next] = world.pool.slice(3);
        if (unresolved === undefined || next === undefined)
          throw new Error("a scene draws six asks");
        const stream = Target.streamOf(world.targetOf(op));
        for (const ask of settled) {
          expect(yield* grant(world.granted(ask, op), world.build)).toBe("kept");
          expect(yield* put(world.start(ask, op), stream, world.build)).toBe("kept");
          expect(yield* put(world.result(ask, op, "applied"), stream, world.build)).toBe("kept");
        }
        expect(yield* grant(world.granted(unresolved, op), world.build)).toBe("kept");
        expect(yield* put(world.start(unresolved, op), stream, world.build)).toBe("kept");
        expect(yield* put(world.result(unresolved, op, "unknown"), stream, world.build)).toBe(
          "kept",
        );
        expect(yield* grant(world.granted(next, op), world.build)).toBe("kept");
        expect(
          yield* put(world.start(next, op), stream, world.build),
          "(h'') an unresolved attempt after more than a page of settled ones",
        ).toBe(held ? "target_held" : "kept");
      }).pipe(Effect.provide(gated));
    }),
  runs,
);

// L3. Plant: make `comment` held by `comment` (two comments: the second refused); empty `heldBy.closeNote` (two notes: the second kept).
it.effect.prop(
  "L3 only the pairs heldBy names hold: a pending close holds a close, a note a note, a commit a commit; a pending comment holds no comment, an open no open, and a close neither a note nor a comment on the same number",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = worldOf(drawn);
      const pairs: ReadonlyArray<readonly [Target.Operation, Target.Operation, string]> = [
        ["close", "close", "target_held"],
        ["closeNote", "closeNote", "target_held"],
        ["commit", "commit", "target_held"],
        ["comment", "comment", "kept"],
        ["open", "open", "kept"],
        ["close", "closeNote", "kept"],
        ["close", "comment", "kept"],
        ["closeNote", "close", "kept"],
        ["comment", "close", "kept"],
      ];
      for (const [first, then, expected] of pairs) {
        expect(Target.heldBy[then].includes(first), `${first} then ${then}`).toBe(
          expected === "target_held",
        );
        yield* Effect.gen(function* () {
          const [a, b] = world.asks;
          expect(yield* grant(world.granted(a, first), world.build)).toBe("kept");
          expect(yield* grant(world.granted(b, then), world.build)).toBe("kept");
          const earlier = world.start(a, first);
          expect(yield* put(earlier, Target.streamOf(earlier.target), world.build)).toBe("kept");
          const next = world.start(b, then);
          expect(
            yield* put(next, Target.streamOf(next.target), world.build),
            `${first} then ${then}`,
          ).toBe(expected);
        }).pipe(Effect.provide(gated));
      }
    }),
  runs,
);

// L4. Plant: drop the result rule's same-asker check (the result from another asker kept). Plant: run the authority steps on results, so the late result after expiry is refused; accept a result with no start, so the orphan is
// kept.
it.effect.prop(
  "L4 a result is kept only on its own start, on that start's stream, from the same asker, and no authority step runs on it: a late result after the grant expired and after a later start was held is kept on the original attempt; one with no start, naming another operation's start, from another asker, or on another target's stream is refused",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = worldOf(drawn);
      const op = drawn.operation;
      const other =
        Target.OPERATIONS.find((each) => each !== op && Target.needs[each] === Target.needs[op]) ??
        Target.OPERATIONS.find((each) => each !== op) ??
        op;
      yield* Effect.gen(function* () {
        const [a, b, c] = world.asks;
        const target = world.targetOf(op);
        const stream = Target.streamOf(target);
        // An orphan: no start at all.
        expect(
          yield* put(world.result(c, op, "applied"), stream, world.build),
          "(n) no start",
        ).not.toBe("kept");
        // A grant that expires a minute after the start, a start, and a later ask that is held or refused.
        expect(
          yield* grant(
            world.granted(a, op, { expires: DateTime.add(world.started, { minutes: 1 }) }),
            world.build,
          ),
        ).toBe("kept");
        expect(yield* put(world.start(a, op), stream, world.build)).toBe("kept");
        expect(yield* grant(world.granted(b, op), world.build)).toBe("kept");
        yield* put(world.start(b, op), stream, world.build);
        // Naming another operation's start: the ask has a start, but not of that operation.
        if (other !== op) {
          expect(
            yield* put(world.result(a, other, "applied"), stream, world.build),
            "(n) another operation's start",
          ).not.toBe("kept");
        }
        // From another asker: the start of this ask and operation is this asker's.
        expect(
          yield* put(world.result(a, op, "applied", { asker: world.other }), stream, world.build),
          "(n) a result from another asker",
        ).not.toBe("kept");
        // On another target's stream: the start is on this one.
        const away = Target.streamOf(world.targetOf(op, { id: drawn.id + 1 }));
        expect(
          yield* put(world.result(a, op, "applied"), away, world.build),
          "(n) another stream",
        ).not.toBe("kept");
        // Late, after the grant expired, and stamped with another build: still kept on the original attempt.
        const late = world.result(a, op, "unknown", {
          at: DateTime.add(world.started, { hours: 2 }),
        });
        expect(yield* put(late, stream, world.otherBuild), "(n) late").toBe("kept");
        const statuses = BotWrite.attempts(yield* entriesOf(stream));
        expect(
          Result.map(statuses, (all) => all.find((each) => each.start.ask === a)?._tag),
        ).toEqual(Result.succeed("Unknown"));
      }).pipe(Effect.provide(gated));
    }),
  runs,
);

// L11. Plant: build the law world's ledger with an empty admission list.
it.effect.prop(
  "L11 the law world's ledger runs the one admission list the Worker uses, and it is live: a start with no grant is refused through it and keeps nothing",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = worldOf(drawn);
      const [ask] = world.asks;
      const started = world.start(ask, drawn.operation);
      const run = yield* World.within(
        {
          file: Law.tomlOf({
            appId: 1,
            askers: [
              { name: drawn.asker, binding: Law.bindingOf(drawn.asker), token: "0".repeat(64) },
            ],
            rows: [Law.FETCHER],
          }),
          env: {},
          answers: [],
        },
        () => Effect.orDie(put(started, Target.streamOf(started.target), world.build)),
        (answer) => Effect.succeed({ status: 0, headers: [], body: answer, failures: [] }),
      );
      expect(run.body).toBe("no_grant");
      expect(run.entries.filter((entry) => entry.stream.startsWith(Target.PREFIX))).toEqual([]);
      expect(BotWriteGate.admissions).toHaveLength(1);
    }),
  runs,
);

// D10 of the plan for ticket 3912. Plant: drop the gate's lookup of the start's `Requested` (every miss kept); drop the ask's comparison, the
// asker's or the digest's, one plant each (that miss kept).
it.effect.prop(
  "D10 a start of a request kept before permits is kept only with its own Requested: one that names no request, one whose request was never kept, and one whose Requested is of another ask, another asker or another digest are refused no_request and keep nothing",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = worldOf(drawn);
      const op = drawn.operation;
      const [ask, another] = world.asks;
      const own = { asker: world.asker, ask, ...requestOf(ask) };
      const cases: ReadonlyArray<{
        readonly label: string;
        readonly requested?: Asked;
        readonly start?: "none";
        readonly expected: string;
      }> = [
        { label: "control: its own", requested: own, expected: "kept" },
        { label: "no request", requested: own, start: "none", expected: "no_request" },
        { label: "no Requested", expected: "no_request" },
        { label: "another ask", requested: { ...own, ask: another }, expected: "no_request" },
        {
          label: "another asker",
          requested: { ...own, asker: world.other },
          expected: "no_request",
        },
        {
          label: "another digest",
          requested: { ...own, digest: requestOf(another).digest },
          expected: "no_request",
        },
      ];
      for (const each of cases) {
        yield* Effect.gen(function* () {
          expect(yield* grant(world.granted(ask, op), world.build)).toBe("kept");
          // Every entry is on the start's own request stream, so a miss is what the entry says and never where it is.
          if (each.requested !== undefined)
            expect(yield* putRequested(each.requested, own)).toBe("kept");
          const start = world.start(
            ask,
            op,
            undefined,
            each.start === undefined ? {} : { request: each.start },
          );
          const stream = Target.streamOf(start.target);
          expect(yield* putAlone(start, stream, world.build), each.label).toBe(each.expected);
          expect(yield* entriesOf(stream), each.label).toHaveLength(
            each.expected === "kept" ? 1 : 0,
          );
        }).pipe(Effect.provide(gated));
      }
    }),
  runs,
);

// N8 of the plan for ticket 4079. Plants: drop the gate's lookup of the permit, then its ask's comparison, then its target's (that miss kept); ask a
// permit of a row with no `sends` (its control refused).
it.effect.prop(
  "N8 a start of a request whose runs take a send permit is kept only with that request's permit, for the start's own ask and target; every miss is refused no_request and keeps nothing; the ask its Requested names does not matter, and a request kept before permits asks for none",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = worldOf(drawn);
      const op = drawn.operation;
      const [ask, another] = world.asks;
      const own = { asker: world.asker, ask, ...requestOf(ask) };
      const target = world.targetOf(op);
      const elsewhereTarget = world.targetOf(op, { id: drawn.id + 1 });
      const renamed = world.targetOf(op, { typed: elsewhere(drawn.repository) });
      const cases: ReadonlyArray<{
        readonly label: string;
        readonly requested: Asked;
        readonly sends?: "by_permit";
        readonly permit?: readonly [Asked, Target.Target];
        readonly expected: string;
      }> = [
        {
          label: "control: its own permit",
          requested: own,
          sends: "by_permit",
          permit: [own, target],
          expected: "kept",
        },
        {
          label: "a rerun's permit: the first ask kept the Requested",
          requested: { ...own, ask: another },
          sends: "by_permit",
          permit: [own, target],
          expected: "kept",
        },
        {
          label: "the same repository id under another path",
          requested: own,
          sends: "by_permit",
          permit: [own, renamed],
          expected: "kept",
        },
        { label: "no permit", requested: own, sends: "by_permit", expected: "no_request" },
        {
          label: "the permit of another ask",
          requested: own,
          sends: "by_permit",
          permit: [{ ...own, ask: another }, target],
          expected: "no_request",
        },
        {
          label: "a permit for another target",
          requested: own,
          sends: "by_permit",
          permit: [own, elsewhereTarget],
          expected: "no_request",
        },
        {
          label: "another digest, with its own permit",
          requested: { ...own, digest: requestOf(another).digest },
          sends: "by_permit",
          permit: [own, target],
          expected: "no_request",
        },
        {
          label: "another asker, with its own permit",
          requested: { ...own, asker: world.other },
          sends: "by_permit",
          permit: [own, target],
          expected: "no_request",
        },
        { label: "control: kept before permits", requested: own, expected: "kept" },
        {
          label: "kept before permits, another ask",
          requested: { ...own, ask: another },
          expected: "no_request",
        },
      ];
      for (const each of cases) {
        yield* Effect.gen(function* () {
          expect(yield* grant(world.granted(ask, op), world.build)).toBe("kept");
          expect(yield* putRequested(each.requested, own, undefined, each.sends)).toBe("kept");
          if (each.permit !== undefined) expect(yield* putPermitted(...each.permit)).toBe("kept");
          const stream = Target.streamOf(target);
          expect(
            yield* putAlone(world.start(ask, op, target), stream, world.build),
            each.label,
          ).toBe(each.expected);
          expect(yield* entriesOf(stream), each.label).toHaveLength(
            each.expected === "kept" ? 1 : 0,
          );
        }).pipe(Effect.provide(gated));
      }
    }),
  runs,
);

/** A start as ticket 3803 kept it, before requests: its JSON written out, never made by today's class. */
const oldStart = (
  world: ReturnType<typeof worldOf>,
  ask: string,
  operation: Target.Operation,
): Schema.JsonObject => {
  const target = world.targetOf(operation);
  const { host, id, path } = target.repository;
  return {
    _tag: "WriteStarted",
    asker: world.asker,
    ask,
    at: DateTime.formatIso(world.started),
    operation,
    target: { ...target, repository: { host, id, path } },
  };
};

// D11 of the plan for ticket 3912. Plant: make `WriteStarted.request` required (no old start reads); make its id and digest two optional
// fields (a start with half a request reads).
it.effect.prop(
  "D11 a start kept before requests reads and holds as it did, for all five operations: pending with no result, unknown or applied by its result, and its late result still lands; a start with half a request does not read",
  { drawn: scene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = worldOf(drawn);
      for (const op of Target.OPERATIONS) {
        const holds = Target.heldBy[op].includes(op);
        for (const [known, status] of [
          [undefined, "Pending"],
          ["unknown", "Unknown"],
          ["applied", "Applied"],
        ] as const) {
          const label = `${op} ${status}`;
          yield* Effect.gen(function* () {
            const [old, next] = world.asks;
            const stream = Target.streamOf(world.targetOf(op));
            const statuses = Effect.map(entriesOf(stream), (all) =>
              Result.map(BotWrite.attempts(all), (each) => each.map((one) => one._tag)),
            );
            yield* putOld(oldStart(world, old, op), startedId(op, old), stream);
            expect(yield* statuses, label).toEqual(Result.succeed(["Pending"]));
            if (known !== undefined) {
              expect(
                yield* put(world.result(old, op, known), stream, world.build),
                `${label}: its late result`,
              ).toBe("kept");
            }
            expect(yield* statuses, label).toEqual(Result.succeed([status]));
            expect(yield* grant(world.granted(next, op), world.build)).toBe("kept");
            expect(yield* put(world.start(next, op), stream, world.build), label).toBe(
              holds && status !== "Applied" ? "target_held" : "kept",
            );
          }).pipe(Effect.provide(gatedAfterOld));
        }
        const [ask] = world.asks;
        const whole = oldStart(world, ask, op);
        const { id, digest } = requestOf(ask);
        expect(Option.isSome(BotWrite.recordOf({ body: whole })), `${op} old`).toBe(true);
        for (const [request, reads] of [
          [{ id, digest }, true],
          [{ id }, false],
          [{ digest }, false],
          [{ id, digest: "not a digest" }, false],
        ] as const) {
          expect(
            Option.isSome(BotWrite.recordOf({ body: { ...whole, request } })),
            `${op} ${JSON.stringify(Object.keys(request))}`,
          ).toBe(reads);
        }
      }
    }),
  runs,
);
