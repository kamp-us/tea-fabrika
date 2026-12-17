// The span and log laws (S1 to S5, T8, T9, X1, X2, L3 from `pages.test-support.ts` and S6 from `name-pages.test-support.ts`), which a provider that makes its spans on the Ledger's own side runs apart.
import { describe, expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Array as Arr,
  Cause,
  Effect,
  Exit,
  Fiber,
  Inspectable,
  Option,
  Predicate,
  References,
  Schema,
} from "effect";

import { draw } from "../Draw.test-support.ts";
import { EmptyTypes } from "../Errors.ts";
import {
  outcomeStep,
  endings,
  outcomeTexture,
  txFlows,
  asRevision,
  between,
  countBytes,
  failedWith,
  flows,
  inStream,
  interleaving,
  kept,
  ledgerAttributes,
  drawnMoves,
  NAME_CHARS,
  needles,
  answered,
  play,
  reachable,
  readTexture,
  refusedStreams,
  recording,
  said,
  secretTexture,
  type Service,
  send,
  sendRaw,
  takeRaw,
  type SentEntry,
  showsAny,
  spanText,
  STREAMS,
  streamsWritten,
  TYPES,
  answerKind,
  take,
  textBetween,
  watching,
} from "../Ledger.test-support.ts";
import { Ledger, RemoteLedger } from "../Ledger.ts";
import {
  listRaw,
  LONE_PREFIXES,
  NAME_POOL,
  NAMES_LIMIT,
  namesOf,
  namesTexture,
  startingWith,
  writeNames,
} from "../Streams.test-support.ts";
import {
  entryFor,
  historyMoves,
  letOthersRun,
  playMoves,
  put,
  WAIT_LIMIT,
  WAITED,
  waitRaw,
  waitTexture,
} from "../Wait.test-support.ts";
import {
  type Subject,
  type SuiteOptions,
  REQUESTS,
  clock,
  wanted,
  onFresh,
} from "./common.test-support.ts";
import { listPageSpans } from "./name-pages.test-support.ts";
import { readPageSpans } from "./pages.test-support.ts";

/** What the span laws draw once: where to write, what type, a leaf, a limit and a word. */
const spanTexture = Arbitrary.all({
  stream: between(0, 4),
  type: between(0, 3),
  leaf: between(0, 1_000_000),
  limit: between(200, 600),
  word: textBetween(NAME_CHARS, 1, 20),
});

/** A getter that answers `first` the first time it is read and `later` every time after. */
const changing = <A>(first: A, later: A): (() => A) => {
  const reads = { count: 0 };

  return () => {
    reads.count += 1;

    return reads.count === 1 ? first : later;
  };
};

/** One append of the append span law: what is sent, and the answer and the span attributes it must give. */
interface Spec {
  readonly id: string;
  readonly stream: string;
  readonly entryId: string;
  /** The entry sent. An object with a `type` is the one `typeTwice` changes. */
  readonly entry: {
    readonly type: string;
    readonly body: unknown;
    readonly metadata?: unknown;
  } | null;
  /** The `expectedRevision` sent, when one is. */
  readonly expected?: number;
  /** Whether the check gets as far as reading `expectedRevision` (its step 7), and so reads it once. */
  readonly reads: boolean;
  /** The options as the probe made them; the options of `expected` when it is not there. */
  readonly options?: unknown;
  readonly outcome: string;
  readonly attributes: Readonly<Record<string, unknown>>;
}

const sendSpec = (ledger: Service, call: Spec) =>
  sendRaw(ledger, {
    stream: call.stream,
    id: call.entryId,
    entry: call.entry,
    options:
      call.options ??
      (call.expected === undefined ? undefined : { expectedRevision: call.expected }),
  });

/** The same append with a type that is another text each time it is read: the check reads it once, and a span that reads it again says the other. */
const typeTwice = (call: Spec): Spec =>
  call.entry === null
    ? call
    : {
        ...call,
        id: `${call.id}, with a type that changes each time it is read`,
        entry: Object.defineProperty({ ...call.entry }, "type", {
          enumerable: true,
          get: changing(call.entry.type, `${call.entry.type}-again`),
        }),
      };

/** What an `expectedRevision` that no check reads answers the first time it is read: a number that no span may hold, so a read by the span shows. */
const STRAY = 98;

/** The same append with an `expectedRevision` that is another number each time it is read: it answers what the call sent first, so a refusal before step 7 reads none. */
const expectedTwice = (call: Spec): Spec => ({
  ...call,
  id: `${call.id}, with an expectedRevision that changes each time it is read`,
  options: Object.defineProperty({}, "expectedRevision", {
    enumerable: true,
    get: changing(call.reads ? call.expected : STRAY, 99),
  }),
});

/** Each way an append's parts are read twice, for an append that is refused or resent. */
const readTwice = (call: Spec): ReadonlyArray<Spec> =>
  call.entry === null ? [expectedTwice(call)] : [typeTwice(call), expectedTwice(call)];

/** What an append's span holds before the entry has been checked at all. */
const APPEND = {
  "messaging.system.name": "kalfa.ledger",
  "messaging.operation.name": "append",
  "messaging.operation.type": "send",
} as const;

/** What a transaction's span holds from the start: it has no operation type, since none of the messaging types fits a transaction. */
export const TRANSACTION = {
  "messaging.system.name": "kalfa.ledger",
  "messaging.operation.name": "transaction",
} as const;

/** What a read's span holds from the start. */
const READ = {
  "messaging.system.name": "kalfa.ledger",
  "messaging.operation.name": "read",
  "messaging.operation.type": "receive",
} as const;

/** What a wait's span holds from the start: it has no operation type, since a wait answers a revision and no message. */
const WAIT = {
  "messaging.system.name": "kalfa.ledger",
  "messaging.operation.name": "wait",
} as const;

/** What a list's span holds from the start: it has no operation type, since a list of names is no messaging operation. */
const STREAMS_START = {
  "messaging.system.name": "kalfa.ledger",
  "messaging.operation.name": "streams",
} as const;

export const spans = <E>(name: string, subject: Subject<E>, options: SuiteOptions): void => {
  const run = draw(options.runs, options.timeout);
  const fresh = onFresh(subject);

  describe(`${name}: the span and log laws of a Ledger`, () => {
    // Plant: check the shape before entering the span (e); drop `kalfa.ledger.expected_revision` (r); write `messaging.system`; name the span `ledger.write`.
    it.effect.prop(
      "S1 the append span: each append ends exactly one span named ledger.append, also when refused, with the attributes of its answer and no other kalfa.ledger or messaging key, and a refusal's span ends failed with that refusal",
      { texture: spanTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const stream = Arr.getUnsafe(STREAMS, texture.stream);
          const type = Arr.getUnsafe(TYPES, texture.type);
          const entry = { type, body: { leaf: texture.leaf } };
          const other = { type, body: { leaf: texture.leaf + 1 } };
          const big = { type, body: { big: "x".repeat(texture.limit) } };

          const counted = (id: string, value: SentEntry) =>
            countBytes(stream, id, value.type, value.body, {});

          const checked = (id: string, value: SentEntry) => ({
            ...APPEND,
            "messaging.destination.name": stream,
            "messaging.message.id": id,
            "kalfa.ledger.type": value.type,
            "kalfa.ledger.bytes": counted(id, value),
          });

          const placed = (revision: number, position: number, answer: string) => ({
            "kalfa.ledger.answer": answer,
            "kalfa.ledger.revision": revision,
            "kalfa.ledger.position": position,
          });

          const spec = (
            id: string,
            call: Pick<Spec, "entryId" | "entry" | "expected" | "reads">,
            outcome: string,
            attributes: Readonly<Record<string, unknown>>,
            at: string = stream,
          ): Spec => ({ id, stream: at, outcome, attributes, ...call });

          // What an append that goes on past the checks of a refused part still says: the refusals' attributes, and the stream and id it read right.
          const named = (id: string) => ({
            ...APPEND,
            "messaging.destination.name": stream,
            "messaging.message.id": id,
          });

          const refusals: ReadonlyArray<Spec> = [
            spec(
              "resent, with a stale expectedRevision",
              { entryId: "s1", entry, expected: 0, reads: true },
              said.placed(1, 1),
              {
                ...checked("s1", entry),
                "kalfa.ledger.expected_revision": 0,
                ...placed(1, 1, "resent"),
              },
            ),
            spec("IdReused", { entryId: "s1", entry: other, reads: true }, said.idReused, {
              ...checked("s1", other),
              "error.type": "IdReused",
            }),
            spec(
              "RevisionConflict",
              { entryId: "s3", entry, expected: 0, reads: true },
              said.conflict(0, 2),
              {
                ...checked("s3", entry),
                "kalfa.ledger.expected_revision": 0,
                "error.type": "RevisionConflict",
                "kalfa.ledger.actual_revision": 2,
              },
            ),
            // The span carries the bytes the refusal carries.
            spec(
              "TooBig",
              { entryId: "s4", entry: big, reads: true },
              said.tooBig(counted("s4", big), texture.limit),
              {
                ...checked("s4", big),
                "error.type": "TooBig",
                "kalfa.ledger.limit": texture.limit,
              },
            ),
            // The expected revision passed its check before the size did not, so the span holds it.
            spec(
              "TooBig with an expectedRevision",
              { entryId: "s4b", entry: big, expected: 7, reads: true },
              said.tooBig(counted("s4b", big), texture.limit),
              {
                ...checked("s4b", big),
                "kalfa.ledger.expected_revision": 7,
                "error.type": "TooBig",
                "kalfa.ledger.limit": texture.limit,
              },
            ),
            spec(
              "BadEntry for the stream",
              { entryId: "s5", entry, reads: false },
              said.badEntry("stream"),
              { ...APPEND, "error.type": "BadEntry" },
              "",
            ),
            spec("BadEntry for the id", { entryId: "", entry, reads: false }, said.badEntry("id"), {
              ...APPEND,
              "messaging.destination.name": stream,
              "error.type": "BadEntry",
            }),
            spec(
              "BadEntry for the entry",
              { entryId: "s6", entry: null, reads: false },
              said.badEntry("entry"),
              {
                ...named("s6"),
                "error.type": "BadEntry",
              },
            ),
            spec(
              "BadEntry for the type",
              { entryId: "s7", entry: { type: "", body: {} }, reads: false },
              said.badEntry("type"),
              { ...named("s7"), "error.type": "BadEntry" },
            ),
            spec(
              "BadEntry for the body",
              { entryId: "s8", entry: { type, body: Number.NaN }, reads: false },
              said.badEntry("body"),
              { ...named("s8"), "kalfa.ledger.type": type, "error.type": "BadEntry" },
            ),
            spec(
              "BadEntry for the metadata",
              { entryId: "s9", entry: { type, body: {}, metadata: null }, reads: false },
              said.badEntry("metadata"),
              { ...named("s9"), "kalfa.ledger.type": type, "error.type": "BadEntry" },
            ),
            spec(
              "BadEntry for the expectedRevision",
              { entryId: "s10", entry, expected: -1, reads: true },
              said.badEntry("expectedRevision"),
              { ...named("s10"), "kalfa.ledger.type": type, "error.type": "BadEntry" },
            ),
          ];

          // Each refusal and each resend is sent again with a type that is another text each time it is read, and again with an expectedRevision that is another
          // number each time it is read: the span says what the check read, whatever answer or refusal it ends with.
          const probed = refusals.flatMap(readTwice);

          const calls: ReadonlyArray<Spec> = [
            spec("kept", { entryId: "s1", entry, reads: true }, said.placed(1, 1), {
              ...checked("s1", entry),
              ...placed(1, 1, "placed"),
            }),
            spec(
              "kept with an expectedRevision",
              { entryId: "s2", entry: other, expected: 1, reads: true },
              said.placed(2, 2),
              {
                ...checked("s2", other),
                "kalfa.ledger.expected_revision": 1,
                ...placed(2, 2, "placed"),
              },
            ),
            ...refusals,
            ...probed,
            typeTwice(
              spec("kept", { entryId: "s11", entry, reads: true }, said.placed(3, 3), {
                ...checked("s11", entry),
                ...placed(3, 3, "placed"),
              }),
            ),
            expectedTwice(
              spec("kept", { entryId: "s12", entry, expected: 3, reads: true }, said.placed(4, 4), {
                ...checked("s12", entry),
                "kalfa.ledger.expected_revision": 3,
                ...placed(4, 4, "placed"),
              }),
            ),
          ];

          const watch = yield* watching;

          const outcomes = yield* fresh(
            Effect.gen(function* () {
              const ledger = yield* Ledger;

              return yield* Effect.forEach(calls, (call) => Effect.exit(sendSpec(ledger, call)), {
                concurrency: 1,
              });
            }),
            texture.limit,
          ).pipe(Effect.withTracer(watch.tracer));

          const appended = watch.spans.filter((span) => span.name === "ledger.append");

          expect(appended.length, "each append ends exactly one span named ledger.append").toBe(
            calls.length,
          );

          for (const [at, call] of calls.entries()) {
            const span = Arr.getUnsafe(appended, at);

            expect(answered(Arr.getUnsafe(outcomes, at)), `${call.id}: the answer`).toBe(
              call.outcome,
            );
            expect(span.status._tag, `${call.id}: the span ended`).toBe("Ended");

            expect(
              ledgerAttributes(span),
              `${call.id}: the attributes of its answer, and no other kalfa.ledger or messaging key`,
            ).toStrictEqual(call.attributes);

            const failure = failedWith(span);

            if (call.id.startsWith("kept") || call.id.startsWith("resent")) {
              expect(Option.isNone(failure), `${call.id}: the span did not fail`).toBe(true);
            } else {
              expect(
                Option.map(failure, (error) => answered(Exit.fail(error))),
                `${call.id}: the span ends failed with the refusal`,
              ).toEqual(Option.some(call.outcome));
            }
          }
        }),
      run,
    );

    // Plant: count the stream's entries, not the ones given (p); leave `error.type` off the failed read (v).
    it.effect.prop(
      "S2 the read span: each read run to its end ends exactly one span named ledger.read, with the stream, after, the types when given and the count of entries given, and an EmptyTypes read's span ends failed with error.type",
      { texture: readTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const moves = drawnMoves(texture.run);
          const expected = kept(moves);
          const watch = yield* watching;

          const typeLists: ReadonlyArray<Arr.NonEmptyReadonlyArray<string> | undefined> = [
            undefined,
            [Arr.getUnsafe(TYPES, 0)],
            [Arr.getUnsafe(TYPES, 1), Arr.getUnsafe(TYPES, 2)],
          ];

          const reads: Array<{
            readonly stream: string;
            readonly after: number;
            readonly types: Arr.NonEmptyReadonlyArray<string> | undefined;
          }> = [];

          for (const stream of streamsWritten(moves)) {
            const head = inStream(expected, stream).length;

            for (const after of [0, Math.floor(head / 2), head + 1]) {
              for (const types of typeLists) {
                reads.push({ stream, after, types });
              }
            }
          }

          const answers = yield* fresh(
            Effect.gen(function* () {
              const ledger = yield* Ledger;
              yield* play(ledger, moves, clock);

              const given = yield* Effect.forEach(
                reads,
                (each) =>
                  take(
                    ledger,
                    each.stream,
                    asRevision(each.after),
                    each.types === undefined ? undefined : { types: each.types },
                  ),
                { concurrency: 1 },
              );

              const empty = yield* Effect.exit(
                take(ledger, Arr.getUnsafe(STREAMS, 0), asRevision(0), { types: [] }),
              );

              // (u) Streams no append would take, of every class of (e): nothing to read, and a span with no destination.
              const refusedReads = yield* Effect.forEach(
                refusedStreams(texture.shape),
                (each) => Effect.exit(takeRaw(ledger, { stream: each.value, after: 0 })),
                { concurrency: 1 },
              );

              return { given, empty, refusedReads };
            }),
          ).pipe(Effect.withTracer(watch.tracer));

          const read = watch.spans.filter((span) => span.name === "ledger.read");

          expect(read.length, "each read ends exactly one span named ledger.read").toBe(
            reads.length + 1 + refusedStreams(texture.shape).length,
          );

          for (const [at, each] of reads.entries()) {
            const span = Arr.getUnsafe(read, at);
            const { "kalfa.ledger.types": typesGiven, ...attributes } = ledgerAttributes(span);
            const label = `${each.stream} after ${each.after} types ${JSON.stringify(each.types)}`;

            expect(span.status._tag, `${label}: the span ended`).toBe("Ended");
            expect(Option.isNone(failedWith(span)), `${label}: the span did not fail`).toBe(true);
            expect(
              attributes,
              `${label}: the attributes of its answer, and no other kalfa.ledger or messaging key`,
            ).toStrictEqual({
              ...READ,
              "messaging.destination.name": each.stream,
              "kalfa.ledger.after": each.after,
              "messaging.batch.message_count": wanted(expected, each.stream, each.after, each.types)
                .length,
            });

            if (each.types === undefined) {
              expect(typesGiven, `${label}: no types given, no attribute`).toBeUndefined();
            } else {
              const text = Inspectable.toStringUnknown(typesGiven);

              expect(
                each.types.every((type) => text.includes(type)),
                `${label}: the types given are in the attribute`,
              ).toBe(true);
            }
          }

          const failed = Arr.getUnsafe(read, reads.length);
          const { "kalfa.ledger.types": _, ...attributes } = ledgerAttributes(failed);

          expect(answerKind(answers.empty), "an empty list of types fails the read").toBe(
            "EmptyTypes",
          );
          expect(attributes, "the failed read's span says why and holds no count").toStrictEqual({
            ...READ,
            "messaging.destination.name": Arr.getUnsafe(STREAMS, 0),
            "kalfa.ledger.after": 0,
            "error.type": "EmptyTypes",
          });
          expect(
            Option.map(failedWith(failed), (error) =>
              Schema.is(EmptyTypes)(error) ? "EmptyTypes" : "another error",
            ),
            "the span ends failed with EmptyTypes",
          ).toEqual(Option.some("EmptyTypes"));

          // (u) A stream name no append would take reads nothing, and its span names no destination.
          for (const [at, refused] of refusedStreams(texture.shape).entries()) {
            const span = Arr.getUnsafe(read, reads.length + 1 + at);
            const label = `a read of ${refused.id}`;

            expect(
              answerKind(Arr.getUnsafe(answers.refusedReads, at)),
              `${label}: reads nothing`,
            ).toBe("ok");
            expect(ledgerAttributes(span), `${label}: the span has no destination`).toStrictEqual({
              ...READ,
              "kalfa.ledger.after": 0,
              "messaging.batch.message_count": 0,
            });
          }
        }),
      run,
    );

    // Plant: turn tracing on again inside `append` with `Effect.withTracerEnabled(true)`; and inside `transaction` (n); and only where a transaction fails with a thrown refusal (n).
    it.effect.prop(
      "S3 the tracer off: appends, reads and transactions under Effect.withTracerEnabled(false) leave the tracer held in memory empty, while the same calls with it on make spans, for a transaction of each ending (n)",
      { texture: interleaving, outcome: outcomeTexture },
      ({ texture, outcome }) =>
        Effect.gen(function* () {
          const moves = drawnMoves(texture);
          const drawn = endings(outcome);

          expect(
            drawn.map((each) => each.id),
            "the generator reaches every ending",
          ).toHaveLength(1 + 5 + 1);

          const scenarios = drawn.flatMap((ending) =>
            [0, 1, outcome.many].map((keeps) => ({ ending, keeps })),
          );

          const program = fresh(
            Effect.gen(function* () {
              const ledger = yield* Ledger;
              yield* play(ledger, moves, clock);
              yield* Effect.forEach(
                streamsWritten(moves),
                (stream) => take(ledger, stream, asRevision(0)),
                {
                  concurrency: 1,
                },
              );

              // A transaction that returns, one that throws each refusal and one that dies each make a span of their own, keeping none, one and many.
              yield* send(ledger, "ci/transactions", "known", {
                type: "T",
                body: { leaf: outcome.leaf },
              });

              for (const [at, scenario] of scenarios.entries()) {
                yield* Effect.exit(
                  ledger.transaction(
                    outcomeStep(scenario.keeps, scenario.ending, at, outcome, "ci/transactions"),
                  ),
                );
              }
            }),
          );

          const on = yield* watching;
          yield* program.pipe(Effect.withTracer(on.tracer));

          expect(
            on.spans.filter((span) => span.name === "ledger.append").length,
            "with tracing on, each append outside a step makes a span",
          ).toBe(moves.length + 1);
          expect(
            on.spans.filter((span) => span.name === "ledger.read").length,
            "and each read",
          ).toBe(streamsWritten(moves).length);
          expect(
            on.spans.filter((span) => span.name === "ledger.transaction").length,
            "and each transaction",
          ).toBe(scenarios.length);

          const off = yield* watching;
          yield* program.pipe(Effect.withTracerEnabled(false), Effect.withTracer(off.tracer));

          expect(
            off.spans.map((span) => span.name),
            "with tracing off, no span",
          ).toEqual([]);
        }),
      run,
    );

    // Plant: count a resend in `messaging.batch.message_count` (n); set `error.type` on a transaction that returned (n); name the span `ledger.turn` (n); open a `ledger.append` span for each append inside (n).
    it.effect.prop(
      "T8 the transaction span: each transaction ends exactly one span named ledger.transaction and no ledger.append span, with the system and the operation name transaction, the count of entries it kept, error.type the thrown refusal's tag or _OTHER for a defect, no other kalfa.ledger or messaging key, and a failed transaction's span ends failed",
      { texture: outcomeTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const watch = yield* watching;
          const drawn = endings(texture);

          expect(
            drawn.map((each) => each.id),
            "the generator reaches every ending",
          ).toHaveLength(1 + 5 + 1);

          const scenarios = drawn.flatMap((ending) =>
            [0, 1, texture.many].map((keeps) => ({
              ending,
              keeps,
              id: `${ending.id}, keeping ${keeps}`,
            })),
          );

          yield* fresh(
            Effect.gen(function* () {
              const ledger = yield* Ledger;

              yield* send(ledger, REQUESTS, "known", { type: "T", body: { leaf: texture.leaf } });

              const appendsBefore = watch.spans.filter(
                (span) => span.name === "ledger.append",
              ).length;

              for (const [at, scenario] of scenarios.entries()) {
                yield* Effect.exit(
                  ledger.transaction(
                    outcomeStep(scenario.keeps, scenario.ending, at, texture, REQUESTS),
                  ),
                );
              }

              expect(
                watch.spans.filter((span) => span.name === "ledger.append").length,
                "no append inside a step makes a ledger.append span",
              ).toBe(appendsBefore);
            }),
          ).pipe(Effect.withTracer(watch.tracer));

          const made = watch.spans.filter((span) => span.name === "ledger.transaction");

          expect(
            made.length,
            "each transaction ends exactly one span named ledger.transaction",
          ).toBe(scenarios.length);

          for (const [at, scenario] of scenarios.entries()) {
            const span = Arr.getUnsafe(made, at);
            const { "messaging.batch.message_count": count, ...attributes } =
              ledgerAttributes(span);
            const ended = Predicate.isTagged(span.status, "Ended") ? span.status : undefined;

            expect(ended, `${scenario.id}: the span ended`).toBeDefined();

            if (scenario.ending.id === "returns") {
              expect(
                attributes,
                `${scenario.id}: its attributes, and no other kalfa.ledger or messaging key`,
              ).toStrictEqual(TRANSACTION);
              expect(
                count,
                `${scenario.id}: the entries it kept, and not a resend or a refused append`,
              ).toBe(scenario.keeps);
              expect(
                ended !== undefined && Exit.isSuccess(ended.exit),
                `${scenario.id}: the span did not fail`,
              ).toBe(true);
            } else {
              expect(
                attributes,
                `${scenario.id}: its attributes, and no other kalfa.ledger or messaging key`,
              ).toStrictEqual({
                ...TRANSACTION,
                "error.type": scenario.ending.refusal?._tag ?? "_OTHER",
              });
              // A transaction that gave up kept nothing: it holds no count, or a count of none.
              expect(count ?? 0, `${scenario.id}: a failed transaction kept none`).toBe(0);
              expect(
                ended !== undefined && Exit.isFailure(ended.exit),
                `${scenario.id}: the span ended failed`,
              ).toBe(true);

              if (scenario.ending.refusal !== undefined) {
                expect(
                  Option.map(failedWith(span), (error) => answered(Exit.fail(error))),
                  `${scenario.id}: the span ends failed with the thrown refusal`,
                ).toEqual(Option.some(answered(Exit.fail(scenario.ending.refusal))));
              } else {
                expect(
                  ended !== undefined &&
                    Exit.isFailure(ended.exit) &&
                    Cause.hasDies(ended.exit.cause),
                  `${scenario.id}: the span ends failed with a defect`,
                ).toBe(true);
              }
            }
          }
        }),
      run,
    );

    // Plant: annotate the transaction span with the kept entries' bodies (y); `Effect.logDebug` the step's refused entry (y).
    it.effect.prop(
      "T9 [secrets] a transaction holds no body or metadata: for every flow, no span name, attribute, event or failure text, no log line at any level, and no text of the transaction's answer or refusal holds the secret in any form",
      { texture: secretTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const drawn = txFlows(texture);

          expect(
            drawn.map((flow) => flow.id),
            "the generator reaches every flow",
          ).toEqual([
            "kept",
            "resent",
            "refused as IdReused",
            "refused as TooBig",
            "refused as BadEntry for its metadata",
            "thrown as IdReused",
            "thrown as TooBig",
            "thrown as BadEntry for its metadata",
          ]);

          for (const flow of drawn) {
            const watch = yield* watching;
            const log = recording();

            const exit = yield* fresh(
              Effect.gen(function* () {
                return yield* flow.run(yield* Ledger);
              }),
              flow.limit,
            ).pipe(
              Effect.provide(log.layer),
              Effect.provideService(References.MinimumLogLevel, "All"),
              Effect.withTracer(watch.tracer),
            );

            expect(answerKind(exit), `${flow.id}: the answer`).toBe(flow.answer);
            expect(
              watch.spans.some((span) => span.name === "ledger.transaction"),
              `${flow.id}: the tracer saw the transaction`,
            ).toBe(true);

            // What the answer shows: a refusal's own text, or what a step returned (a refusal among it too).
            const answer = Exit.isFailure(exit)
              ? (() => {
                  const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));

                  return [
                    Cause.pretty(exit.cause),
                    ...Cause.prettyErrors(exit.cause).map(
                      (each) => `${each.message}\n${each.stack ?? ""}`,
                    ),
                    String(error),
                    JSON.stringify(error),
                    Inspectable.toStringUnknown(error),
                    ...(error !== undefined && Predicate.isObject(error) ? reachable(error) : []),
                  ];
                })()
              : [
                  String(exit.value),
                  JSON.stringify(exit.value),
                  Inspectable.toStringUnknown(exit.value),
                  ...(Predicate.isObject(exit.value) ? reachable(exit.value) : []),
                ];

            expect(
              showsAny([...watch.spans.map(spanText), ...log.lines, ...answer], needles(texture)),
              `${flow.id}: no span, log line or answer holds the secret in any form`,
            ).toEqual([]);
          }
        }),
      run,
    );

    // Plant: annotate the span with the body's JSON (y); annotate a refused entry's metadata (y).
    it.effect.prop(
      "X1 [secrets] spans hold no body or metadata: for every flow, no span name, attribute, event or failure text holds the secret in any form",
      { texture: secretTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          for (const flow of flows(texture)) {
            const watch = yield* watching;

            const exit = yield* fresh(
              Effect.gen(function* () {
                return yield* flow.run(yield* Ledger);
              }),
              flow.limit,
            ).pipe(Effect.withTracer(watch.tracer));

            expect(answerKind(exit), `${flow.id}: the answer`).toBe(flow.answer);
            expect(
              watch.spans.some((span) => span.name === "ledger.append"),
              `${flow.id}: the tracer saw the append`,
            ).toBe(true);
            expect(
              showsAny(watch.spans.map(spanText), needles(texture)),
              `${flow.id}: no span holds the secret in any form`,
            ).toEqual([]);
          }
        }),
      run,
    );

    // Plant: `Effect.logDebug` the entry on `IdReused`.
    it.effect.prop(
      "X2 [secrets] logs hold no body or metadata: for every flow, no line at any level of a recording logger holds the secret in any form",
      { texture: secretTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          for (const flow of flows(texture)) {
            const log = recording();

            const exit = yield* fresh(
              Effect.gen(function* () {
                return yield* flow.run(yield* Ledger);
              }),
              flow.limit,
            ).pipe(
              Effect.provide(log.layer),
              Effect.provideService(References.MinimumLogLevel, "All"),
            );

            expect(answerKind(exit), `${flow.id}: the answer`).toBe(flow.answer);
            expect(
              showsAny(log.lines, needles(texture)),
              `${flow.id}: no log line holds the secret in any form`,
            ).toEqual([]);
          }
        }),
      run,
    );

    // Plant: set messaging.destination.name before the name's check (h); drop kalfa.ledger.after (b); set kalfa.ledger.revision to after plus 1 in place of the
    // answer (a); turn the tracer on again inside wait (the tracer off).
    it.effect.prop(
      "S4 the wait span: each wait that answers ends one span named ledger.wait with the system, the operation, the stream, after and the revision answered and no other kalfa.ledger or messaging key, a wait on a name an append refuses has no destination and ends interrupted, and with the tracer off no span is made",
      { texture: waitTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const watch = yield* watching;
          const refused = [
            ...refusedStreams(texture.shape),
            { id: "(h) a stream that is a symbol", value: Symbol("stream") },
          ];

          const answers = yield* fresh(
            Effect.gen(function* () {
              const ledger = yield* RemoteLedger;
              const heads = yield* playMoves(ledger, historyMoves(texture), texture.leaf);
              const head = heads.of(WAITED);

              // (a) At once, from 0 on a stream of two entries or more.
              const atOnce = yield* waitRaw(ledger, WAITED, 0);

              // (b) Once the stream grows.
              const growing = yield* Effect.forkChild(waitRaw(ledger, WAITED, head));

              yield* letOthersRun;
              yield* put(ledger, WAITED, "s4-grow", entryFor("s4-grow", texture.leaf));

              const grown = yield* Fiber.join(growing);

              // (h) A name an append refuses: interrupted while open.
              for (const each of refused) {
                const fiber = yield* Effect.forkChild(waitRaw(ledger, each.value, 0));

                yield* letOthersRun;
                yield* Fiber.interrupt(fiber);
              }

              // The tracer off: a wait at once, and one that waits for an append.
              yield* waitRaw(ledger, WAITED, 0).pipe(Effect.withTracerEnabled(false));

              const quiet = yield* Effect.forkChild(
                waitRaw(ledger, WAITED, head + 1).pipe(Effect.withTracerEnabled(false)),
              );

              yield* letOthersRun;
              yield* put(ledger, WAITED, "s4-quiet", entryFor("s4-quiet", texture.leaf));
              yield* Fiber.join(quiet);

              return { head, atOnce, grown };
            }),
            WAIT_LIMIT,
          ).pipe(Effect.withTracer(watch.tracer));

          const waited = watch.spans.filter((span) => span.name === "ledger.wait");

          expect(waited.length, "each wait ends one span, and none with the tracer off").toBe(
            2 + refused.length,
          );

          const [atOnce, grown, ...interrupted] = waited;

          for (const [id, span, after, revision] of [
            ["(a) at once", atOnce, 0, answers.atOnce],
            ["(b) once grown", grown, answers.head, answers.grown],
          ] as const) {
            expect(span?.status._tag, `${id}: the span ended`).toBe("Ended");
            expect(
              Option.isNone(span === undefined ? Option.none() : failedWith(span)),
              `${id}: the span did not fail`,
            ).toBe(true);
            expect(
              span === undefined ? {} : ledgerAttributes(span),
              `${id}: the attributes of its answer, and no other kalfa.ledger or messaging key`,
            ).toStrictEqual({
              ...WAIT,
              "messaging.destination.name": WAITED,
              "kalfa.ledger.after": after,
              "kalfa.ledger.revision": revision,
            });
          }

          for (const [at, span] of interrupted.entries()) {
            const id = Arr.getUnsafe(refused, at).id;
            const { status } = span;

            expect(
              Predicate.isTagged(status, "Ended") &&
                Exit.isFailure(status.exit) &&
                Cause.hasInterrupts(status.exit.cause),
              `${id}: the span ended interrupted`,
            ).toBe(true);
            expect(
              ledgerAttributes(span),
              `${id}: the span has no destination and no revision`,
            ).toStrictEqual({
              ...WAIT,
              "kalfa.ledger.after": 0,
            });
          }
        }),
      run,
    );

    // Plant: count every stream in the log, not the ones given (i); set kalfa.ledger.prefix before the lone-surrogate check (k); count the names with
    // messaging.batch.message_count (i).
    it.effect.prop(
      "S5 the list span: each list run to its end ends one span named ledger.streams with the system, the operation, the prefix and the count of names given and no other kalfa.ledger or messaging key, a prefix that is not well-formed has no prefix attribute, and with the tracer off no span is made",
      { texture: namesTexture },
      ({ texture }) =>
        Effect.gen(function* () {
          const watch = yield* watching;
          const names = namesOf(texture);
          const asked = ["", ...NAME_POOL, "ci/", "a_", "no-such-stream"];

          const given = yield* fresh(
            Effect.gen(function* () {
              const ledger = yield* RemoteLedger;

              yield* writeNames(ledger, texture);

              const lists = yield* Effect.forEach(asked, (prefix) => listRaw(ledger, prefix));

              yield* Effect.forEach(LONE_PREFIXES, (prefix) => listRaw(ledger, prefix));
              yield* listRaw(ledger, "").pipe(Effect.withTracerEnabled(false));

              return lists;
            }),
            NAMES_LIMIT,
          ).pipe(Effect.withTracer(watch.tracer));

          const listed = watch.spans.filter((span) => span.name === "ledger.streams");

          expect(listed.length, "each list ends one span, and none with the tracer off").toBe(
            asked.length + LONE_PREFIXES.length,
          );

          for (const [at, prefix] of asked.entries()) {
            const span = Arr.getUnsafe(listed, at);
            const count = Arr.getUnsafe(given, at).length;
            const id = `prefix ${JSON.stringify(prefix)}`;

            expect(count, `${id}: the names given`).toBe(startingWith(names, prefix).length);
            expect(span.status._tag, `${id}: the span ended`).toBe("Ended");
            expect(
              ledgerAttributes(span),
              `${id}: the prefix and the count given, and no other key`,
            ).toStrictEqual({
              ...STREAMS_START,
              "kalfa.ledger.prefix": prefix,
              "kalfa.ledger.stream_count": count,
            });
          }

          for (const [at, prefix] of LONE_PREFIXES.entries()) {
            expect(
              ledgerAttributes(Arr.getUnsafe(listed, asked.length + at)),
              `(k) prefix ${JSON.stringify(prefix)}: no prefix attribute, and none given`,
            ).toStrictEqual({ ...STREAMS_START, "kalfa.ledger.stream_count": 0 });
          }
        }),
      run,
    );

    readPageSpans(subject, options);
    listPageSpans(subject, options);
  });
};
