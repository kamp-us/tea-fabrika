// F1, F2, F6, F8 and F13, the remote ledger through both halves (ticket 2090): `serve` on one end of a memory pair, `layer` on the other, with the
// JSON-RPC format. They run in Node on every pull request; the halves touch no platform.
import { expect, it } from "@effect/vitest";
import * as MemorySocket from "@kalfa/transport/memory";
import { Arbitrary, Context, Effect, Exit, Fiber, Layer, Result, Stream } from "effect";

import { RuleOne, RuleTwo } from "../Admissions.test-support.ts";
import { draw } from "../Draw.test-support.ts";
import { Revision } from "../Entry.ts";
import { Placed, Position } from "../Entry.ts";
import { EntryId } from "../EntryId.ts";
import { upTo } from "../laws/common.test-support.ts";
import { answered, between, NAME_CHARS, take, textBetween } from "../Ledger.test-support.ts";
import { RemoteLedger } from "../Ledger.ts";
import type { LedgerAdmission } from "../LedgerAdmission.ts";
import * as LedgerTest from "../LedgerTest.test-support.ts";
import * as MemoryLedger from "../MemoryLedger.ts";
import { defaults } from "../Settings.ts";
import {
  answerValue,
  halves,
  logsOf,
  nextCall,
  rawEnd,
  commandOver,
  atOnceTexture,
} from "./Wire.test-support.ts";

/** The runs of the drawn laws here. */
// ---- F1: the suites through the two halves

// F1. Plant: send `after` as `after + 1`; end a read at its first page with no `Ended`; forget to run the read's guards (the guard laws see a far
// EmptyTypes instead of a local defect).
const throughHalves: LedgerTest.RemoteSubject<unknown> = {
  ledger: (settings) =>
    Layer.effect(
      RemoteLedger,
      Effect.gen(function* () {
        const logs = yield* logsOf(MemoryLedger.layer(settings), MemoryLedger.layer(settings));

        return (yield* halves(logs)).ledger;
      }),
    ),
};
const suiteOptions = { runs: { fast: 5, full: 100 }, timeout: 120_000 };

LedgerTest.suite("F1 the two halves over a connection", throughHalves, suiteOptions);
LedgerTest.waits("F1 the two halves over a connection", throughHalves, suiteOptions);
LedgerTest.streams("F1 the two halves over a connection", throughHalves, suiteOptions);

// U1 to U6 through the two halves (3224). Plant: serve a Follow as a read that ends (its clean Ended fails the follow BadRow: U1 is red); keep
// one `last` for every follow of the command's half (U6's later follows drop what an earlier one gave: the law's timeout fires).
LedgerTest.follows("F1 the two halves over a connection", throughHalves, {
  runs: { fast: 3, full: 50 },
  timeout: 120_000,
});

// ---- F2: admissions through the halves

/** What (f) draws: the words of the entries and the reasons each admission gives. */
const admissionTexture = Arbitrary.all({
  word: textBetween(NAME_CHARS, 1, 12),
  first: textBetween(NAME_CHARS, 1, 30),
  second: textBetween(NAME_CHARS, 1, 30),
});

/** An admission that lets every entry in, or refuses each with `reason`. */
const admission = (reason: string | undefined): LedgerAdmission => ({
  admit: () => (reason === undefined ? Result.void : Result.fail(reason)),
});

/** (f) each list of admissions: none, one that admits, the first of two refuses, the second of two refuses. */
const admissionCases = (first: string, second: string) =>
  [
    { id: "no admission", tags: [] as const, one: undefined, two: undefined },
    { id: "one that admits", tags: [RuleOne] as const, one: undefined, two: undefined },
    { id: "the first of two refuses", tags: [RuleOne, RuleTwo] as const, one: first, two: second },
    {
      id: "the second of two refuses",
      tags: [RuleOne, RuleTwo] as const,
      one: undefined,
      two: second,
    },
  ] as const;

/** The app's ledger with these admissions, as the app hands it to `Logs.layer`. */
const admitted = (
  tags: ReadonlyArray<typeof RuleOne | typeof RuleTwo>,
  one: string | undefined,
  two: string | undefined,
) =>
  MemoryLedger.layer(defaults, tags).pipe(
    Layer.provide(
      Layer.merge(Layer.succeed(RuleOne, admission(one)), Layer.succeed(RuleTwo, admission(two))),
    ),
  );

// F2. Plant: in `answer`, map every failure of an append to Unreachable; serve every connection from a memory ledger with no admissions.
it.effect.prop(
  "F2 a far append gives exactly what the same append to the app's own layer gives: Placed for one admitted, and the same AdmissionRefused, admission and reason, for one refused, with nothing kept",
  { texture: admissionTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      for (const each of admissionCases(texture.first, texture.second)) {
        const stream = `ci/${texture.word}`;
        const entry = { type: "Charged", body: { word: texture.word } };

        const far = yield* Effect.scoped(
          Effect.gen(function* () {
            const logs = yield* logsOf(
              admitted(each.tags, each.one, each.two),
              MemoryLedger.layer(),
            );
            const { ledger } = yield* halves(logs);
            const exit = yield* Effect.exit(
              ledger.append(stream, EntryId.make(`a-${texture.word}`), entry),
            );
            const kept = yield* take(logs.app, stream, 0);

            return { answer: answered(exit), kept: kept.length };
          }),
        );

        const near = yield* Effect.scoped(
          Effect.gen(function* () {
            const ledger = Context.get(
              yield* Layer.build(admitted(each.tags, each.one, each.two)),
              RemoteLedger,
            );
            const exit = yield* Effect.exit(
              ledger.append(stream, EntryId.make(`a-${texture.word}`), entry),
            );
            const kept = yield* take(ledger, stream, 0);

            return { answer: answered(exit), kept: kept.length };
          }),
        );

        expect(far, each.id).toEqual(near);
        expect(far.kept, `${each.id}: kept only when admitted`).toBe(
          each.one === undefined && each.two === undefined ? 1 : 0,
        );
      }
    }),
  draw({ fast: 5, full: 100 }, 120_000),
);

// ---- F6: calls at once

/** How long a law waits for a call that must answer while a wait is open: a call held up behind the wait never answers. */
const HELD_UP = "1 second";

// F6. Plant: run calls one at a time in `serve` (the append behind the wait never answers, so the law's timeout fires).
it.live.prop(
  "F6 calls at once: a wait open on a stream holds up no append, read or list on the same connection, the wait answers after the append past it, and answers that come back in any order each reach their own call",
  { texture: atOnceTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      // Through both halves: the wait stays open while the other calls answer.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const memory = yield* logsOf(MemoryLedger.layer(), MemoryLedger.layer());
          // The app's log, counting the waits running in it, so the law knows the wait reached the app before the other calls go.
          let waits = 0;
          const app = RemoteLedger.of({
            ...memory.app,
            wait: (stream, after) =>
              Effect.acquireUseRelease(
                Effect.sync(() => (waits += 1)),
                () => memory.app.wait(stream, after),
                () => Effect.sync(() => (waits -= 1)),
              ),
          });
          const { ledger } = yield* halves({ app, spans: memory.spans });
          const waited = `w/${texture.word}`;
          const other = `o/${texture.word}`;
          const waiting = yield* Effect.forkChild(ledger.wait(waited, Revision.make(0)));

          while (waits === 0) {
            yield* Effect.sleep("1 millis");
          }

          const others = yield* Effect.all(
            [
              ...upTo(texture.appends).map((n) =>
                Effect.asVoid(
                  ledger.append(other, EntryId.make(`o-${n}`), { type: "T", body: { n } }),
                ),
              ),
              ...upTo(texture.reads).map(() => Effect.asVoid(take(ledger, other, 0))),
              ...upTo(texture.lists).map(() =>
                Effect.asVoid(Stream.runCollect(ledger.streams(""))),
              ),
            ],
            { concurrency: "unbounded" },
          ).pipe(Effect.timeout(HELD_UP), Effect.exit);

          expect(
            Exit.isSuccess(others),
            "the appends, reads and lists answered while the wait was open",
          ).toBe(true);
          expect(waiting.pollUnsafe(), "the wait is still open").toBeUndefined();

          yield* ledger
            .append(waited, EntryId.make("past"), { type: "T", body: {} })
            .pipe(Effect.timeout(HELD_UP));

          expect(
            yield* Fiber.join(waiting).pipe(Effect.timeout(HELD_UP)),
            "the wait answers the append past it",
          ).toBe(1);
        }),
      );

      // Through a stand-in app end that answers by hand, in a drawn order.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const [client, gateway] = yield* MemorySocket.pair;
          const app = yield* rawEnd(gateway);
          const ledger = yield* commandOver(client, "app");
          const count = texture.appends + 2;
          const calls = yield* Effect.forkChild(
            Effect.forEach(
              upTo(count),
              (n) =>
                ledger.append(`s/${texture.word}`, EntryId.make(`id-${n}`), {
                  type: "T",
                  body: { n },
                }),
              { concurrency: "unbounded" },
            ),
          );
          const received = yield* Effect.forEach(upTo(count), () => nextCall(app));
          const shuffled = received
            .map((each, at) => ({ each, key: texture.order[at % texture.order.length] ?? 0, at }))
            .toSorted((a, b) => a.key - b.key || b.at - a.at);

          for (const { each } of shuffled) {
            if (each.call._tag !== "Append") {
              return yield* Effect.die(new Error(`a stand-in read a ${each.call._tag}`));
            }

            const n = Number(each.call.id.slice(3));

            yield* app.send(
              answerValue({
                _tag: "Appended",
                ref: each.call.ref,
                exit: Exit.succeed(
                  Placed.make({ revision: Revision.make(n), position: Position.make(n * 10) }),
                ),
              }),
            );
          }

          const placed = yield* Fiber.join(calls).pipe(Effect.timeout(HELD_UP));

          expect(
            placed.map((each) => [each.revision, each.position]),
            "each call got the answer made for its own id",
          ).toEqual(upTo(count).map((n) => [n, n * 10]));
        }),
      );
    }),
  draw({ fast: 5, full: 100 }, 120_000),
);

// ---- F8: direct writes from two commands

/** What F8 draws: the entries the stream holds first, and the words of the two writers' entries. */
const directTexture = Arbitrary.all({
  history: between(0, 3),
  word: textBetween(NAME_CHARS, 1, 10),
});

// F8. Plant: make the command's half add the head of its last read as `expectedRevision` (the second append is refused with RevisionConflict).
it.effect.prop(
  "F8 direct writes, decision 1885: two command halves on two connections each read the stream, then each appends its own id with no expected revision; both are placed and both entries are kept",
  { texture: directTexture },
  ({ texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const logs = yield* logsOf(MemoryLedger.layer(), MemoryLedger.layer());
        const first = (yield* halves(logs)).ledger;
        const second = (yield* halves(logs)).ledger;
        const stream = `incidents/${texture.word}`;

        for (const n of upTo(texture.history)) {
          yield* logs.app.append(stream, EntryId.make(`h-${n}`), { type: "T", body: { n } });
        }

        yield* take(first, stream, 0);
        yield* take(second, stream, 0);

        const exits = [
          yield* Effect.exit(
            first.append(stream, EntryId.make("one"), { type: "Declared", body: { by: "one" } }),
          ),
          yield* Effect.exit(
            second.append(stream, EntryId.make("two"), { type: "Declared", body: { by: "two" } }),
          ),
        ];

        expect(
          exits.map(answered).map((each) => each.split(" ")[0]),
          "both placed",
        ).toEqual(["placed", "placed"]);
        expect((yield* take(logs.app, stream, 0)).length, "both kept").toBe(texture.history + 2);
      }),
    ),
  draw({ fast: 3, full: 50 }, 120_000),
);

// ---- F13: one Logs, many connections

// F13. Plant: build the app's layer inside `serve` (each connection gets its own empty ledger).
it.effect(
  "F13 scenario: Logs.layer builds each log's layer once, and two connections served from one Logs see the same ledger: an append on one is read on the other",
  () =>
    // scenario: two connections and one layer; no drawn value changes how often a layer is built.
    Effect.scoped(
      Effect.gen(function* () {
        let builds = 0;
        const counted = Layer.effect(
          RemoteLedger,
          Effect.andThen(
            Effect.sync(() => {
              builds += 1;
            }),
            Effect.map(Layer.build(MemoryLedger.layer()), (built) =>
              Context.get(built, RemoteLedger),
            ),
          ),
        );
        const logs = yield* logsOf(counted, MemoryLedger.layer());
        const one = (yield* halves(logs)).ledger;
        const two = (yield* halves(logs)).ledger;

        yield* one.append("shared/stream", EntryId.make("from-one"), {
          type: "T",
          body: { from: "one" },
        });

        expect(
          (yield* take(two, "shared/stream", 0)).map((entry) => entry.id),
          "read on the other",
        ).toEqual(["from-one"]);
        expect(builds, "the app's layer was built once").toBe(1);
      }),
    ),
);
