// The command's half against a stand-in app end that answers by hand: every answer a call can get reaches it as the call's own value or error, and an
// invalid answer tied to a call fails that call `BadRow`. These laws run in Node on every pull request.
import { expect, it } from "@effect/vitest";
import * as MemorySocket from "@kalfa/transport/memory";
import { Cause, Effect, Exit, Fiber, Option, Predicate, Redacted, Schema, Stream } from "effect";

import { draw } from "../Draw.test-support.ts";
import { Placed, Position, Revision } from "../Entry.ts";
import { EntryId } from "../EntryId.ts";
import * as Errors from "../Errors.ts";
import { answerKind, defectText } from "../Ledger.test-support.ts";
import type { RemoteLedger } from "../Ledger.ts";
import type { Answer } from "./internal/wire.ts";
import {
  answerTexture,
  answerValue,
  appendExits,
  asSent,
  commandOver,
  entriesOf,
  lineCounts,
  nextCall,
  rawEnd,
  type RawEnd,
  readEnds,
  waitExits,
} from "./Wire.test-support.ts";

/** The runs of the drawn laws here. */
/** The command's half on `app`, against a stand-in app end, for the scope. */
const standIn = Effect.gen(function* () {
  const [client, gateway] = yield* MemorySocket.pair;
  const app = yield* rawEnd(gateway);
  const ledger = yield* commandOver(client, "app");

  return { app, ledger };
});

/** An error as the laws compare it: its tag and its fields, with no cause. */
const fields = (error: unknown): string =>
  Predicate.isObject(error)
    ? JSON.stringify(
        Object.entries(error)
          .filter(([key]) => key !== "cause")
          .toSorted(([a], [b]) => a.localeCompare(b)),
      )
    : String(error);

/** What an exit was, as the laws compare it: a success's value as JSON, an error's tag and fields, or a defect's text. */
const compared = (exit: Exit.Exit<unknown, unknown>): string => {
  if (Exit.isSuccess(exit)) {
    return `ok ${JSON.stringify(exit.value)}`;
  }

  const error = Cause.findErrorOption(exit.cause);

  return Option.isSome(error) ? `fail ${fields(error.value)}` : `die ${defectText(exit) ?? "?"}`;
};

/** Whether the error an exit failed with holds an empty hidden cause, as a failure that crossed the wire must. */
const emptyCause = (exit: Exit.Exit<unknown, unknown>): boolean => {
  const error = Exit.isFailure(exit)
    ? Option.getOrUndefined(Cause.findErrorOption(exit.cause))
    : undefined;

  return (
    Predicate.hasProperty(error, "cause") &&
    Redacted.isRedacted(error.cause) &&
    Redacted.value(error.cause) === undefined
  );
};

/** Every value a stream gave before it ended, and how it ended. */
const collected = <A, E>(stream: Stream.Stream<A, E>) =>
  Effect.gen(function* () {
    const seen: Array<A> = [];
    const exit = yield* Effect.exit(
      Stream.runForEach(stream, (value) => Effect.sync(() => seen.push(value))),
    );

    return { seen, exit };
  });

/** A call forked, the call the stand-in read for it, and the answers the stand-in sends back for its `ref`. */
const answeringRaw = <A>(
  app: RawEnd,
  call: Effect.Effect<A>,
  answers: (ref: number) => ReadonlyArray<Schema.Json>,
) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(call);
    const { call: read } = yield* nextCall(app);

    for (const each of answers(read.ref)) {
      yield* app.send(each);
    }

    return yield* Fiber.join(fiber);
  });

/** The same, with answers the wire's schema writes. */
const answering = <A>(
  app: RawEnd,
  call: Effect.Effect<A>,
  answers: (ref: number) => ReadonlyArray<Answer>,
) => answeringRaw(app, call, (ref) => answers(ref).map(answerValue));

const append = (ledger: RemoteLedger["Service"]) =>
  Effect.exit(ledger.append("ci/requests", EntryId.make("x"), { type: "T", body: {} }));

const wait = (ledger: RemoteLedger["Service"]) =>
  Effect.exit(ledger.wait("ci/requests", Revision.make(0)));

// F3. Plant: decode an append's exit with the failures only (a refusal comes back as BadRow); send an Interrupt when any call's scope closes, answered or
// not.
it.effect.prop(
  "F3 every answer a call can get reaches it as the call's own value or error, tag and fields: an append's Placed, each refusal, each failure and a defect; a wait's revision, failures and defect; a read's and a list's 0, 1, n and 300 lines, then each way they end, and a failure's hidden cause is empty on the caller's side; a call that got its answer sends no Interrupt",
  { texture: answerTexture },
  ({ texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { app, ledger } = yield* standIn;

        for (const each of appendExits(texture)) {
          const exit = yield* answering(app, append(ledger), (ref) => [
            { _tag: "Appended", ref, exit: each.value },
          ]);

          expect(compared(exit), `an append answered ${each.id}`).toBe(compared(each.value));

          if (Errors.Failure.members.some((member) => member.identifier === each.id)) {
            expect(emptyCause(exit), `${each.id}: its hidden cause is empty`).toBe(true);
          }
        }

        for (const each of waitExits(texture)) {
          const exit = yield* answering(app, wait(ledger), (ref) => [
            { _tag: "Waited", ref, exit: each.value },
          ]);

          expect(compared(exit), `a wait answered ${each.id}`).toBe(compared(each.value));
        }

        for (const count of lineCounts(texture)) {
          const entries = entriesOf(texture, count);

          for (const end of readEnds(texture)) {
            const read = yield* answering(
              app,
              collected(ledger.read("ci/requests", Revision.make(0))),
              (ref) => [
                ...entries.map((entry): Answer => ({ _tag: "Line", ref, entry })),
                { _tag: "Ended", ref, exit: end.value },
              ],
            );
            const listed = yield* answering(app, collected(ledger.streams("s/")), (ref) => [
              ...entries.map((entry): Answer => ({ _tag: "Name", ref, name: `s/${entry.id}` })),
              { _tag: "Ended", ref, exit: end.value },
            ]);

            expect(
              read.seen,
              `a read of ${count} lines that ends with ${end.id}: every entry first`,
            ).toEqual(entries);
            expect(compared(read.exit), `a read that ends with ${end.id}`).toBe(
              compared(end.value),
            );
            expect(
              listed.seen,
              `a list of ${count} names that ends with ${end.id}: every name first`,
            ).toEqual(entries.map((entry) => `s/${entry.id}`));
            expect(
              answerKind(listed.exit),
              `a list that ends with ${end.id}: EmptyTypes is a read's own, so a list given it fails BadRow`,
            ).toBe(end.id === "EmptyTypes" ? "BadRow" : answerKind(end.value));
          }
        }

        // Frames come in the order they were sent, so once this last call is read, any Interrupt sent before it has been read too.
        yield* answering(app, append(ledger), (ref) => [
          { _tag: "Appended", ref, exit: Exit.succeed(placed) },
        ]);
        expect(
          app.received
            .flatMap((each) => Option.toArray(asSent(each.value)))
            .filter((each) => each._tag === "Interrupt"),
          "a call that got its answer sends no Interrupt",
        ).toEqual([]);
      }),
    ),
  draw({ fast: 5, full: 100 }, 120_000),
);

/** A nested record of a JSON value, by key, for a law that breaks one place of a value the wire wrote. */
const inner = (value: unknown, key: string): object => {
  const found = Predicate.isObject(value) ? Reflect.get(value, key) : undefined;

  if (!Predicate.isObject(found)) {
    throw new Error(`no record under ${key}`);
  }

  return found;
};

const asJson = Schema.decodeUnknownSync(Schema.Json);

/** A value the wire wrote, copied and broken by `edit`. */
const broken = (value: Schema.Json, edit: (copy: object) => void): Schema.Json => {
  const copy = structuredClone(value);

  edit(inner({ copy }, "copy"));

  return asJson(copy);
};

const placed = Placed.make({ revision: Revision.make(1), position: Position.make(1) });

/** The two calls that answer as a stream of values and then an `Ended`. */
const streamCalls: ReadonlyArray<{
  readonly kind: string;
  readonly call: (ledger: RemoteLedger["Service"]) => Stream.Stream<unknown, unknown>;
}> = [
  { kind: "read", call: (ledger) => ledger.read("ci/requests", Revision.make(0)) },
  { kind: "list", call: (ledger) => ledger.streams("s/") },
];

/** Ends the schema lets through and no call can have: two failures, and an interrupt alone. */
const impossibleEnds = [
  {
    id: "holds two failures",
    exit: Exit.failCause(
      Cause.combine(
        Cause.fail(new Errors.Unreachable({ cause: Redacted.make("one") })),
        Cause.fail(new Errors.StorageFailed({ cause: Redacted.make("two") })),
      ),
    ),
  },
  { id: "is only an interrupt", exit: Exit.interrupt(7) },
] as const;

/** A frame of another method than Transport's. */
const OTHER_METHOD = JSON.stringify({
  jsonrpc: "2.0",
  method: "other",
  params: { value: { ref: 0 } },
});

// F4. Plant: let a tag that does not fit the call through (a Name answers a wait as a revision); fail the connection on an answer for an unknown ref; take
// a read's or a list's Ended as it is, without asking whether it is possible.
it.effect.prop(
  "F4 an answer with a readable ref that does not decode, is not possible or does not fit its call's kind fails that call BadRow, never a defect, and other calls still answer; an answer for an unknown ref changes nothing; a value with no ref, text that is no frame and a frame of another method fail every waiting call BadRow and every later call Unreachable",
  { texture: answerTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const entry = entriesOf(texture, 1)[0];

      if (entry === undefined) {
        return yield* Effect.die(new Error("no entry"));
      }

      const misfits: ReadonlyArray<{
        readonly id: string;
        readonly call: (
          ledger: RemoteLedger["Service"],
        ) => Effect.Effect<Exit.Exit<unknown, unknown>>;
        readonly answer: (ref: number) => Schema.Json;
      }> = [
        {
          id: "an append's Placed is {}",
          call: (ledger: RemoteLedger["Service"]) => append(ledger),
          answer: (ref: number) =>
            broken(answerValue({ _tag: "Appended", ref, exit: Exit.succeed(placed) }), (copy) => {
              Reflect.set(inner(copy, "exit"), "value", {});
            }),
        },
        {
          id: "a read's line has no revision",
          call: (ledger: RemoteLedger["Service"]) =>
            Effect.map(collected(ledger.read("ci/requests", Revision.make(0))), ({ exit }) => exit),
          answer: (ref: number) =>
            broken(answerValue({ _tag: "Line", ref, entry }), (copy) => {
              Reflect.deleteProperty(inner(copy, "entry"), "revision");
            }),
        },
        {
          id: "an append's exit holds two failures",
          call: (ledger: RemoteLedger["Service"]) => append(ledger),
          answer: (ref: number) =>
            answerValue({
              _tag: "Appended",
              ref,
              exit: Exit.failCause(
                Cause.combine(
                  Cause.fail(new Errors.IdReused({})),
                  Cause.fail(new Errors.TooBig({ bytes: texture.bytes, limit: texture.limit })),
                ),
              ),
            }),
        },
        {
          id: "a wait's exit is only an interrupt",
          call: (ledger: RemoteLedger["Service"]) => wait(ledger),
          answer: (ref: number) => answerValue({ _tag: "Waited", ref, exit: Exit.interrupt(7) }),
        },
        {
          id: "a wait is answered with a Name",
          call: (ledger: RemoteLedger["Service"]) => wait(ledger),
          answer: (ref: number) => answerValue({ _tag: "Name", ref, name: texture.word }),
        },
        ...streamCalls.flatMap(({ kind, call }) =>
          impossibleEnds.map(({ id, exit }) => ({
            id: `a ${kind}'s Ended ${id}`,
            call: (ledger: RemoteLedger["Service"]) =>
              Effect.map(collected(call(ledger)), (each) => each.exit),
            answer: (ref: number) => answerValue({ _tag: "Ended", ref, exit }),
          })),
        ),
      ];

      yield* Effect.scoped(
        Effect.gen(function* () {
          const { app, ledger } = yield* standIn;

          for (const misfit of misfits) {
            const exit = yield* answeringRaw(app, misfit.call(ledger), (ref) => [
              misfit.answer(ref),
            ]);

            expect(answerKind(exit), misfit.id).toBe("BadRow");

            const after = yield* answering(app, append(ledger), (ref) => [
              { _tag: "Appended", ref, exit: Exit.succeed(placed) },
            ]);

            expect(answerKind(after), `${misfit.id}: a later call still answers`).toBe("placed");
          }

          // A late answer, for a ref nobody waits on.
          const waited = yield* answering(app, wait(ledger), (ref) => [
            { _tag: "Appended", ref: ref + 1_000, exit: Exit.succeed(placed) },
            { _tag: "Waited", ref: ref + 1_000, exit: Exit.succeed(Revision.make(9)) },
            { _tag: "Waited", ref, exit: Exit.succeed(Revision.make(texture.revision)) },
          ]);

          expect(compared(waited), "an answer for an unknown ref changes nothing").toBe(
            compared(Exit.succeed(texture.revision)),
          );
        }),
      );

      const junk = [
        { id: "a value with no ref", send: (app: RawEnd) => app.send({ hello: texture.word }) },
        {
          id: "text that is no frame",
          send: (app: RawEnd) => app.sendText(`not json ${texture.word}`),
        },
        { id: "a frame of another method", send: (app: RawEnd) => app.sendText(OTHER_METHOD) },
      ];

      for (const each of junk) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { app, ledger } = yield* standIn;
            const appending = yield* Effect.forkChild(append(ledger));
            const reading = yield* Effect.forkChild(
              collected(ledger.read("ci/requests", Revision.make(0))),
            );

            yield* nextCall(app);
            yield* nextCall(app);
            yield* each.send(app);

            expect(answerKind(yield* Fiber.join(appending)), `${each.id}: a waiting append`).toBe(
              "BadRow",
            );
            expect(
              answerKind((yield* Fiber.join(reading)).exit),
              `${each.id}: a waiting read`,
            ).toBe("BadRow");
            expect(answerKind(yield* append(ledger)), `${each.id}: a later call`).toBe(
              "Unreachable",
            );
          }),
        );
      }
    }),
  draw({ fast: 5, full: 100 }, 120_000),
);

it.effect.prop(
  "F15 a read gives only the matching entries before the first line for another stream, then fails BadRow; a later append on the connection still answers",
  { texture: answerTexture },
  ({ texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const { app, ledger } = yield* standIn;
        const entries = entriesOf(texture, 2);

        for (const [index, entry] of entries.entries()) {
          const prefix = entries.slice(0, index);
          const read = yield* answering(
            app,
            collected(ledger.read("ci/requests", Revision.make(0))),
            (ref) => [
              ...prefix.map((matching): Answer => ({ _tag: "Line", ref, entry: matching })),
              { _tag: "Line", ref, entry: { ...entry, stream: "ci/requestsx" } },
              { _tag: "Ended", ref, exit: Exit.void },
            ],
          );

          expect(read.seen, `a read with ${index} matching entries`).toEqual(prefix);
          expect(answerKind(read.exit), `a read with ${index} matching entries`).toBe("BadRow");

          const after = yield* answering(app, append(ledger), (ref) => [
            { _tag: "Appended", ref, exit: Exit.succeed(placed) },
          ]);

          expect(answerKind(after), "a later append still answers").toBe("placed");
        }
      }),
    ),
  draw({ fast: 5, full: 100 }, 120_000),
);
