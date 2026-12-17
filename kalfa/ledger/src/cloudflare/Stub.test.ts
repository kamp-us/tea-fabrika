// S1 to S10, the stub's laws on the channel (tickets 2088 and 3221): `stub` over `Channel.test-support.ts`, an object call as Workers RPC makes one, with
// nothing of Alchemy's, to a Ledger object on the stand-in storage, or to answers a law puts in its place. They run in Node on every pull request; the real
// object call runs the same stub in `Laws.integration.test.ts`. Since ticket 2089 a wait the object parks is woken through the channel's readers: S1 is
// K1, the wait laws with only a wake to end a wait, and S8 is a parked wait's life through the stub.
import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Array as Arr,
  Cause,
  type Duration,
  Effect,
  Exit,
  Fiber,
  Inspectable,
  Layer,
  Option,
  Predicate,
  Redacted,
  Schema,
  Stream,
  Tracer,
} from "effect";

import { draw } from "../Draw.test-support.ts";
import { Revision } from "../Entry.ts";
import { EntryId } from "../EntryId.ts";
import type { StorageFailed } from "../Errors.ts";
import {
  answered,
  answerKind,
  BAD_AFTERS,
  BAD_TYPES,
  between,
  defectText,
  said,
  NAME_CHARS,
  sendRaw,
  shapes,
  shapeTexture,
  spanText,
  takeRaw,
  textBetween,
  watching,
} from "../Ledger.test-support.ts";
import { RemoteLedger } from "../Ledger.ts";
import * as LedgerTest from "../LedgerTest.test-support.ts";
import * as MemoryLedger from "../MemoryLedger.ts";
import { defaults, type Settings } from "../Settings.ts";
import { BAD_PREFIXES, listRaw, LONE_PREFIXES } from "../Streams.test-support.ts";
import { letOthersRun, waitRaw } from "../Wait.test-support.ts";
import {
  answerTexture,
  appendAnswers,
  appended,
  bodyBytes,
  chunked,
  CUT_WAYS,
  cutTexture,
  wideEntries,
  wideLines,
  wideNames,
  comparedAnswer,
  ENDS,
  entriesOf,
  junkAppends,
  junkLines,
  nameLines,
  readLines,
  waitTurns,
} from "./Answers.test-support.ts";
import { type Channel, channel, readers } from "./Channel.test-support.ts";
import { Appended } from "./internal/wire.ts";
import * as LedgerObject from "./LedgerObject.ts";
import { objectServices, standInScoped } from "./Storage.test-support.ts";
import { stub } from "./Stub.ts";

/** The runs of the drawn laws here. */
/** The name the stub is handed: the object's name, as `getByName` takes it. */
const NAME = "app";

/** The name of the reader a stub's waits are parked for. */
const READER = "program-1";

/** The recheck of a stub whose waits only a wake may end: a law's clock never reaches it. */
const NO_RECHECK = "1 hour";

/** A Ledger object on a new stand-in, with these settings, its Waker reaching the channel's readers, and a channel to it, for the scope. */
const objectChannel = (settings: Settings) =>
  Effect.gen(function* () {
    const world = readers();
    const standIn = yield* standInScoped();
    const object = yield* Layer.build(
      LedgerObject.layer(standIn.state, settings).pipe(
        Layer.provide(objectServices(standIn, world.waker)),
      ),
    );
    const calls = yield* LedgerObject.serve.pipe(Effect.provide(object));

    return yield* channel(calls, world);
  });

/** The stub over `wire`, parking its waits as the reader `READER`, joined to the channel's readers. */
const stubOver = (wire: Channel, recheck: Duration.Input = NO_RECHECK) =>
  stub(wire.namespace, NAME, { recheck }).pipe(Layer.provide(wire.readers.reader(READER)));

/** The RemoteLedger the stub gives over `wire`. A canned parked answer is asked again at once: no wake comes to a law's own answers. */
const remoteOver = (wire: Channel, recheck: Duration.Input = "0 millis") =>
  Effect.provide(Effect.service(RemoteLedger), stubOver(wire, recheck));

/** A call no law reaches: every answer a law of (a) to (c) reads is one it put in the object's place. */
const noObject = async (): Promise<never> => {
  throw new Error("no object");
};

const NO_OBJECT: LedgerObject.Calls = {
  append: noObject,
  read: noObject,
  wait: noObject,
  streams: noObject,
};

// ---- S1 and K1: the suites through the stub

// S1. Plant: send the caller's entry as it came (a body with a function rejects the clone: Unreachable, not BadEntry, in the suite's guard laws); decode a
// line's `arrivedAt` as text.
// K1. Plant: the stub ignores `reader.next` and waits only for its recheck (W2's waits never answer: the law's timeout fires).
const throughStub: LedgerTest.RemoteSubject<StorageFailed> = {
  ledger: (settings) => Layer.unwrap(Effect.map(objectChannel(settings), (wire) => stubOver(wire))),
};
const suiteOptions = { runs: { fast: 5, full: 100 }, timeout: 120_000 };

LedgerTest.suite("S1 the stub over an object call", throughStub, suiteOptions);
LedgerTest.waits(
  "K1 the stub over an object call, woken through its reader, with a recheck of 1 hour",
  throughStub,
  suiteOptions,
);
LedgerTest.streams("S1 the stub over an object call", throughStub, suiteOptions);

// U1 to U6 through the stub (3224). Plant: give the stub's `follow` over its read alone, with no wait (a follow ends at the head).
LedgerTest.follows("S1 the stub over an object call", throughStub, {
  runs: { fast: 3, full: 50 },
  timeout: 120_000,
});

// ---- S2: every answer the wire can carry

/** Every value a read or a list gave before it ended, and how it ended, as the laws compare them. */
const collected = <A, E>(stream: Stream.Stream<A, E>) =>
  Effect.gen(function* () {
    const seen: Array<A> = [];
    const exit = yield* Effect.exit(
      Stream.runForEach(stream, (value) => Effect.sync(() => seen.push(value))),
    );

    return { seen, exit };
  });

/** Whether an error's hidden cause is empty, as a failure that crossed the wire must be. */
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

// S2. Plant: map every failure to Unreachable; read `cause` as it came (the decoded error holds the wire's text); decode `Parked` as `Ready` with revision 0
// (the wait answers 0 at its first answer).
it.effect.prop(
  "S2 every answer the wire carries decodes to what the Ledger object answered: the same value, the same error with its fields, the same defect message, a failure's hidden cause empty on the caller's side, a read's and a list's lines in order up to their end, and a wait's answer after its parked answers",
  { texture: answerTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const wire = yield* channel(NO_OBJECT);
      const ledger = yield* remoteOver(wire);

      for (const answer of appendAnswers(texture)) {
        wire.answer("append", { kind: "value", value: appended(answer.value) });

        const exit = yield* Effect.exit(
          ledger.append("ci/requests", EntryId.make("x"), { type: "T", body: {} }),
        );

        expect(comparedAnswer(exit), `${answer.id}: what the stub answered`).toBe(
          comparedAnswer(answer.value),
        );

        if (["Unreachable", "BadRow", "StorageFailed"].includes(answer.id)) {
          expect(emptyCause(exit), `${answer.id}: its hidden cause is empty`).toBe(true);
        }
      }

      for (const end of ENDS) {
        wire.answer("read", { kind: "lines", lines: readLines(texture, end), ending: "end" });
        wire.answer("streams", { kind: "lines", lines: nameLines(texture, end), ending: "end" });

        const read = yield* collected(ledger.read("ci/requests", Revision.make(0)));
        const listed = yield* collected(ledger.streams("s/"));
        const kind = end === "nothing" ? "ok" : end === "a defect" ? "defect" : end;

        expect(read.seen, `a read that ends with ${end}: every entry first`).toEqual(
          entriesOf(texture),
        );
        expect(answerKind(read.exit), `a read that ends with ${end}`).toBe(kind);
        expect(listed.seen, `a list that ends with ${end}: every name first`).toEqual(
          entriesOf(texture).map((entry) => `s/${entry.id}`),
        );
        expect(answerKind(listed.exit), `a list that ends with ${end}`).toBe(kind);
      }

      for (const turn of waitTurns(texture)) {
        wire.answer("wait", { kind: "value", value: turn });
      }

      const before = wire.reached.wait;

      expect(yield* ledger.wait("ci/requests", Revision.make(0)), "the wait's answer").toBe(
        texture.revision,
      );
      expect(wire.reached.wait - before, "one call per parked answer, and one ready").toBe(
        texture.nones + 1,
      );
    }),
  draw({ fast: 10, full: 200 }, 120_000),
);

// ---- S3: answers that do not decode

/** (b) for a read and a list: answers that pass the promise and are no stream, each a value the platform can carry. */
const notStreams = (
  texture: typeof answerTexture extends Arbitrary.Arbitrary<infer A> ? A : never,
) => [
  { id: "an empty record", value: {} },
  { id: "a number", value: texture.revision },
  { id: "the lines as an array", value: readLines(texture, "nothing") },
  { id: "null", value: null },
];

// S3. Plant: `Effect.orDie` on the decode (as Effect RPC's client); map a decode error to Unreachable; hand a read's answer that is no stream to
// `Stream.fromReadableStream` (a defect, not BadRow).
it.effect.prop(
  "S3 an answer that does not decode fails BadRow, never a defect and never Unreachable, with its cause hidden, for an append, a read, a list and a wait",
  { texture: answerTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const wire = yield* channel(NO_OBJECT);
      const ledger = yield* remoteOver(wire);

      for (const junk of junkAppends(texture)) {
        wire.answer("append", { kind: "value", value: junk.value });
        wire.answer("wait", { kind: "value", value: junk.value });
        wire.answer("read", { kind: "lines", lines: [junk.value], ending: "end" });
        wire.answer("streams", { kind: "lines", lines: [junk.value], ending: "end" });

        const exits = {
          append: yield* Effect.exit(
            ledger.append("ci/requests", EntryId.make("x"), { type: "T", body: {} }),
          ),
          wait: yield* Effect.exit(ledger.wait("ci/requests", Revision.make(0))),
          read: (yield* collected(ledger.read("ci/requests", Revision.make(0)))).exit,
          streams: (yield* collected(ledger.streams(""))).exit,
        };

        for (const [call, exit] of Object.entries<Exit.Exit<unknown, unknown>>(exits)) {
          expect(answerKind(exit), `${junk.id}, a ${call}`).toBe("BadRow");
          expect(
            Exit.isFailure(exit) &&
              Predicate.hasProperty(
                Option.getOrUndefined(Cause.findErrorOption(exit.cause)),
                "cause",
              ),
            `${junk.id}, a ${call}: a hidden cause`,
          ).toBe(true);
        }
      }

      for (const junk of junkLines(texture)) {
        wire.answer("read", { kind: "lines", lines: junk.value, ending: "end" });

        expect(
          answerKind((yield* collected(ledger.read("ci/requests", Revision.make(0)))).exit),
          junk.id,
        ).toBe("BadRow");
      }

      // A read or a list whose answer is no stream at all: it crossed, so the object was reached, but there is no body to read.
      for (const notStream of notStreams(texture)) {
        wire.answer("read", { kind: "value", value: notStream.value });
        wire.answer("streams", { kind: "value", value: notStream.value });

        expect(
          answerKind((yield* collected(ledger.read("ci/requests", Revision.make(0)))).exit),
          notStream.id,
        ).toBe("BadRow");
        expect(answerKind((yield* collected(ledger.streams(""))).exit), notStream.id).toBe(
          "BadRow",
        );
      }
    }),
  draw({ fast: 10, full: 200 }, 120_000),
);

// ---- S4: a call that breaks on its way

// S4. Plant: map a rejection to BadRow; map a broken body to BadRow; drop the lines before the break.
it.effect.prop(
  "S4 a call that never reached the object, and a read or a list that broke while it was read, fail Unreachable; a line that is no JSON fails BadRow; and the lines decoded before a break reach the caller first",
  { texture: answerTexture, cut: between(0, 5) },
  ({ texture, cut }) =>
    Effect.gen(function* () {
      const wire = yield* channel(NO_OBJECT);
      const ledger = yield* remoteOver(wire);

      for (const method of ["append", "read", "wait", "streams"] as const) {
        wire.answer(method, { kind: "reject" });
      }

      expect(
        answerKind(
          yield* Effect.exit(ledger.append("s", EntryId.make("x"), { type: "T", body: {} })),
        ),
        "an append",
      ).toBe("Unreachable");
      expect(
        answerKind((yield* collected(ledger.read("s", Revision.make(0)))).exit),
        "a read",
      ).toBe("Unreachable");
      expect(answerKind(yield* Effect.exit(ledger.wait("s", Revision.make(0)))), "a wait").toBe(
        "Unreachable",
      );
      expect(answerKind((yield* collected(ledger.streams(""))).exit), "a list").toBe("Unreachable");

      const lines = readLines({ ...texture, entries: cut }, "nothing");
      const names = nameLines({ ...texture, entries: cut }, "nothing");

      for (const [then, kind] of [
        ["break", "Unreachable"],
        ["garbage", "BadRow"],
      ] as const) {
        wire.answer("read", { kind: "lines", lines, ending: then });
        wire.answer("streams", { kind: "lines", lines: names, ending: then });

        const read = yield* collected(ledger.read("ci/requests", Revision.make(0)));
        const listed = yield* collected(ledger.streams("s/"));

        expect(answerKind(read.exit), `a read with ${cut} lines, then ${then}`).toBe(kind);
        expect(read.seen, `a read with ${cut} lines, then ${then}: the lines first`).toEqual(
          entriesOf({ ...texture, entries: cut }),
        );
        expect(answerKind(listed.exit), `a list with ${cut} lines, then ${then}`).toBe(kind);
        expect(listed.seen.length, `a list with ${cut} lines, then ${then}: the names first`).toBe(
          cut,
        );
      }
    }),
  draw({ fast: 5, full: 100 }, 120_000),
);

// ---- S5: input past the types

/** A record whose `types` throws when it is read. */
const throwingOptions = Object.defineProperty({}, "types", {
  enumerable: true,
  get: () => {
    throw new Error("no types today");
  },
});

/** What a call answered, as the stub and the memory ledger are compared: `answered` for an append, else the kind and a defect's text. */
const spoken = (exit: Exit.Exit<unknown, unknown>): string =>
  `${answerKind(exit)} ${defectText(exit) ?? ""}`;

// S5. Plant: check only the stream and the id on the caller's side (a body with a function reaches the clone); give `types` its own message on the stub.
it.effect.prop(
  "S5 input past the types gets, through the stub, what it gets from the memory ledger, the same refusal with the same part or a defect with the same message, and the object call sees no call",
  { texture: shapeTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const wire = yield* channel(NO_OBJECT);
      const ledger = yield* remoteOver(wire);
      const memory = yield* Effect.provide(
        Effect.service(RemoteLedger),
        MemoryLedger.layer(defaults),
      );

      for (const shape of shapes(texture)) {
        const call = {
          stream: shape.stream,
          id: shape.entryId,
          entry: shape.entry,
          options: shape.options,
        };

        expect(answered(yield* Effect.exit(sendRaw(ledger, call))), shape.id).toBe(
          answered(yield* Effect.exit(sendRaw(memory, call))),
        );
      }

      const reads = [
        ...BAD_AFTERS.map((after) => ({ stream: "s", after, options: undefined })),
        ...BAD_TYPES.map((types) => ({ stream: "s", after: 0, options: { types } })),
        { stream: "s", after: 0, options: throwingOptions },
        { stream: "s", after: 0, options: { types: [] } },
      ];

      for (const read of reads) {
        expect(
          spoken(yield* Effect.exit(takeRaw(ledger, read))),
          `a read of ${Inspectable.toStringUnknown(read.after)} with ${Inspectable.toStringUnknown(read.options)}`,
        ).toBe(spoken(yield* Effect.exit(takeRaw(memory, read))));
      }

      for (const after of BAD_AFTERS) {
        expect(
          spoken(yield* Effect.exit(waitRaw(ledger, "s", after))),
          `a wait after ${Inspectable.toStringUnknown(after)}`,
        ).toBe(spoken(yield* Effect.exit(waitRaw(memory, "s", after))));
      }

      for (const prefix of [...BAD_PREFIXES, ...LONE_PREFIXES]) {
        expect(
          spoken(yield* Effect.exit(listRaw(ledger, prefix))),
          `a list of ${Inspectable.toStringUnknown(prefix)}`,
        ).toBe(spoken(yield* Effect.exit(listRaw(memory, prefix))));
      }

      // A stream name no append would take: a read gives nothing and a wait waits, with no call.
      for (const stream of ["", "\uD800"]) {
        expect(
          yield* takeRaw(ledger, { stream, after: 0 }),
          `a read of ${JSON.stringify(stream)}`,
        ).toEqual([]);

        const waiting = yield* Effect.forkChild(ledger.wait(stream, Revision.make(0)));

        yield* letOthersRun;
        expect(waiting.pollUnsafe(), `a wait on ${JSON.stringify(stream)} waits`).toBeUndefined();
        yield* Fiber.interrupt(waiting);
      }

      expect(wire.reached, "the object call saw no call").toEqual({
        append: 0,
        read: 0,
        wait: 0,
        streams: 0,
      });
    }),
  draw({ fast: 10, full: 200 }, 120_000),
);

// ---- S6: two callers at one head

/** What (e) draws: the entries the stream holds first, and whether the two callers send one id and entry (a resend) or two. */
const twoTexture = Arbitrary.all({
  history: between(0, 3),
  same: between(0, 1),
  word: textBetween(NAME_CHARS, 1, 10),
});

// S6. Plant: decide the conflict on the caller's side from a read made before (both are placed); reject the promise for a refusal.
it.effect.prop(
  "S6 two callers at one head, through two stubs at once with the same expectedRevision: exactly one gets Placed and the other RevisionConflict with the expected revision and the head after the winner, unless both sent the same id and entry, when both get the first Placed; never Unreachable or BadRow",
  { texture: twoTexture },
  ({ texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const standIn = yield* standInScoped();
        const object = yield* Layer.build(
          LedgerObject.layer(standIn.state, defaults).pipe(Layer.provide(objectServices(standIn))),
        );
        const calls = yield* LedgerObject.serve.pipe(Effect.provide(object));
        const first = yield* remoteOver(yield* channel(calls));
        const second = yield* remoteOver(yield* channel(calls));
        const stream = `program/${texture.word}/journal`;

        for (const n of Array.from({ length: texture.history }, (_, index) => index + 1)) {
          yield* first.append(stream, EntryId.make(`h-${n}`), { type: "T", body: { n } });
        }

        const head = Revision.make(texture.history);
        const entry = { type: "TookOver", body: { word: texture.word } };
        const ids = texture.same === 1 ? ["one", "one"] : ["one", "two"];
        const exits = yield* Effect.forEach(
          [first, second],
          (ledger, at) =>
            Effect.exit(
              ledger.append(stream, EntryId.make(Arr.getUnsafe(ids, at)), entry, {
                expectedRevision: head,
              }),
            ),
          { concurrency: "unbounded" },
        );
        const kinds = exits.map(answerKind).toSorted();

        if (texture.same === 1) {
          expect(kinds, "a resend: both get the first Placed").toEqual(["placed", "placed"]);
          expect(answered(Arr.getUnsafe(exits, 0)), "the same Placed").toBe(
            answered(Arr.getUnsafe(exits, 1)),
          );
        } else {
          expect(kinds, "one Placed, one RevisionConflict").toEqual(["RevisionConflict", "placed"]);

          const conflict = exits.map(answered).find((each) => each.includes("RevisionConflict"));

          expect(
            conflict,
            "the conflict names the expected revision and the head after the winner",
          ).toBe(said.conflict(texture.history, texture.history + 1));
        }
      }),
    ),
  draw({ fast: 10, full: 200 }, 120_000),
);

// ---- S7: the stub's spans

/** The span attributes every stub span has. */
const rpcOf = (call: string) => ({
  "rpc.system.name": "workers_rpc",
  "rpc.method": `Ledger/${call}`,
  "server.address": NAME,
});

/** (i) a trace context that is not W3C's, each sent past the types: empty, a version with no ids, a long text, and a drawn word with three dashes. */
const badTraceparents = (word: string): ReadonlyArray<string> => [
  "",
  "00-xyz",
  word.repeat(Math.ceil(1024 / word.length)).slice(0, 1024),
  `00-${word}-${word}-01`,
];

/** The W3C `traceparent` of a span, as the platform's own propagation writes it. */
const traceparentOf = (span: Tracer.Span | undefined): string | undefined =>
  span === undefined
    ? undefined
    : `00-${span.traceId}-${span.spanId}-${span.sampled ? "01" : "00"}`;

/** What S7 draws: a word every name it sends is made of, so a span that holds a name shows it. */
const spanTexture = { word: textBetween(NAME_CHARS, 8, 16), texture: answerTexture };

// S7. Plant: put the stream name on the stub's span; end the read's span when the first line arrives; make one span per wait call; leave `traceparent`
// out of the record (the object's span is no child), for each of append, read, wait and list; decode `traceparent` with a strict schema (a bad one dies the call).
it.effect.prop(
  "S7 each stub call ends exactly one span, ledger.<call>, of kind client, with rpc.system.name, rpc.method and server.address, error.type set exactly when it failed (_OTHER for a defect), the Ledger object's own span its child through the record's traceparent, for an append, a read, a wait and a list; with tracing off no traceparent is sent; a traceparent that is not W3C's leaves the object's span a root and the call answers as usual; a read's span ends when its stream ends, a wait's covers every call it made, parked ones included, and no stub span holds a stream, id, type, body or metadata",
  spanTexture,
  ({ word, texture }) =>
    Effect.gen(function* () {
      const watch = yield* watching;

      yield* Effect.scoped(
        Effect.gen(function* () {
          const wire = yield* objectChannel(defaults);
          const ledger = yield* remoteOver(wire);
          const stream = `ci/${word}-stream`;
          const entry = {
            type: `${word}Type`,
            body: { note: `${word}-body` },
            metadata: { slot: `${word}-slot` },
          };
          const clientSpans = (name: string) =>
            watch.spans.filter((span) => span.name === name && span.kind === "client");
          const lastClient = (name: string) => clientSpans(name).at(-1);

          const expectSpan = (label: string, call: string, errorType: string | undefined) => {
            const span = lastClient(`ledger.${call}`);

            expect(span?.status._tag, `${label}: its span ended`).toBe("Ended");
            expect(
              Object.fromEntries(
                Object.keys(rpcOf(call)).map((key) => [key, span?.attributes.get(key)]),
              ),
              `${label}: the span's RPC names`,
            ).toEqual(rpcOf(call));
            expect(span?.attributes.get("error.type"), `${label}: error.type`).toBe(errorType);
          };

          // A kept append, and the object's own span its child.
          yield* ledger.append(stream, EntryId.make(`${word}-id`), entry);
          expectSpan("a kept append", "append", undefined);

          const parent = lastClient("ledger.append");
          const objectSpans = () =>
            watch.spans.filter((span) => span.name === "ledger.append" && span.kind !== "client");
          const sentAppends = () =>
            wire.sent.filter((each) => each.method === "append").map((each) => each.record);
          const objectSpansOf = (call: string) =>
            watch.spans.filter((span) => span.name === `ledger.${call}` && span.kind !== "client");

          /** The Ledger object's own spans for `call` since `since` are all children of the stub's last span for it, through the record's traceparent. */
          const expectChildren = (call: "read" | "wait" | "streams", since: number) => {
            const client = lastClient(`ledger.${call}`);
            const record = wire.sent.filter((each) => each.method === call).at(-1)?.record;
            const made = objectSpansOf(call).slice(since);

            expect(made.length, `a ${call}: the Ledger object made its own span`).toBeGreaterThan(
              0,
            );
            expect(
              made.map((span) => Option.getOrUndefined(span.parent)?.spanId),
              `a ${call}: the Ledger object's spans are the stub span's children`,
            ).toEqual(made.map(() => client?.spanId));
            expect(
              Predicate.hasProperty(record, "traceparent") ? record.traceparent : undefined,
              `a ${call}: the record carries the stub span's traceparent`,
            ).toBe(traceparentOf(client));
          };

          expect(
            objectSpans().some(
              (span) => Option.getOrUndefined(span.parent)?.spanId === parent?.spanId,
            ),
            "the Ledger object's ledger.append span is the stub span's child",
          ).toBe(true);
          const kept = sentAppends().at(-1);

          expect(
            Predicate.hasProperty(kept, "traceparent") ? kept.traceparent : undefined,
            "the record carries the stub span's traceparent",
          ).toBe(traceparentOf(parent));

          // Tracing off: the record carries no trace context at all. These appends go to a stream of their own, so the read below reads one line.
          const aside = `${stream}-aside`;

          yield* ledger
            .append(aside, EntryId.make(`${word}-off`), entry)
            .pipe(Effect.withTracerEnabled(false));
          expect(
            Predicate.hasProperty(sentAppends().at(-1), "traceparent"),
            "with tracing off, no traceparent is sent",
          ).toBe(false);

          // A trace context that is not W3C's, sent past the types: the call answers as usual, and the object's span has no parent.
          for (const [at, bad] of badTraceparents(word).entries()) {
            const before = objectSpans().length;
            const answer = yield* Effect.promise(() =>
              wire.namespace.getByName(NAME).append({
                stream: aside,
                id: `${word}-bad-${at}`,
                type: "T",
                body: "{}",
                metadata: "{}",
                traceparent: bad,
              }),
            );

            expect(
              comparedAnswer(
                yield* Schema.decodeUnknownEffect(Appended)(answer).pipe(Effect.orDie),
              ),
              `${JSON.stringify(bad.slice(0, 20))}: answered`,
            ).toMatch(/^ok /u);
            expect(
              objectSpans()
                .slice(before)
                .map((span) => Option.isNone(span.parent)),
              `${JSON.stringify(bad.slice(0, 20))}: the object's span is a root`,
            ).toEqual([true]);
          }

          // A refusal the stub makes, one the object makes, a call that never arrived, and a defect.
          yield* Effect.exit(
            sendRaw(ledger, { stream, id: `${word}-x`, entry: { type: "T", body: () => word } }),
          );
          expectSpan("a refused body", "append", "BadEntry");
          yield* Effect.exit(
            ledger.append(stream, EntryId.make(`${word}-id`), { type: "Other", body: {} }),
          );
          expectSpan("a reused id", "append", "IdReused");
          wire.answer("append", { kind: "reject" });
          yield* Effect.exit(ledger.append(stream, EntryId.make(`${word}-y`), entry));
          expectSpan("a call that never arrived", "append", "Unreachable");
          wire.answer("append", {
            kind: "value",
            value: appended(Exit.die(new Error("the ledger died"))),
          });
          yield* Effect.exit(ledger.append(stream, EntryId.make(`${word}-z`), entry));
          expectSpan("a defect", "append", "_OTHER");

          // A read: its span is open while its lines come, and ends with the stream.
          const before = clientSpans("ledger.read").length;
          const objectReadsBefore = objectSpansOf("read").length;
          const open: Array<string> = [];

          yield* Stream.runForEach(ledger.read(stream, Revision.make(0)), () =>
            Effect.sync(() => {
              open.push(clientSpans("ledger.read").at(-1)?.status._tag ?? "none");
            }),
          );
          expect(open, "the read's span is open while its lines come").toEqual(["Started"]);
          expect(clientSpans("ledger.read").length - before, "one read, one span").toBe(1);
          expectSpan("a read", "read", undefined);
          expectChildren("read", objectReadsBefore);

          // A wait over three calls, two of them parked: one span.
          for (const turn of waitTurns({ ...texture, nones: 2 })) {
            wire.answer("wait", { kind: "value", value: turn });
          }

          const waitsBefore = clientSpans("ledger.wait").length;

          yield* ledger.wait(stream, Revision.make(0));
          expect(
            clientSpans("ledger.wait").length - waitsBefore,
            "a wait of three calls, one span",
          ).toBe(1);
          expectSpan("a wait", "wait", undefined);

          // A wait the Ledger object answers: the stream has an entry past revision 0, so its first turn answers it.
          const objectWaitsBefore = objectSpansOf("wait").length;

          yield* ledger.wait(stream, Revision.make(0));
          expectSpan("a wait the object answers", "wait", undefined);
          expectChildren("wait", objectWaitsBefore);

          const objectListsBefore = objectSpansOf("streams").length;

          yield* Stream.runCollect(ledger.streams("ci/"));
          expectSpan("a list", "streams", undefined);
          expectChildren("streams", objectListsBefore);

          const texts = watch.spans.filter((span) => span.kind === "client").map(spanText);

          expect(
            texts.filter((text) => text.includes(word)),
            "no stub span holds a stream, id, type, body or metadata",
          ).toEqual([]);
        }),
      ).pipe(Effect.withTracer(watch.tracer));
    }),
  draw({ fast: 3, full: 50 }, 120_000),
);

// ---- S8: a parked wait through the stub

/** What S8 draws: how many appends to another stream come before the waited one grows. */
const parkedTexture = { others: between(0, 3), word: textBetween(NAME_CHARS, 1, 10) };

// S8. Plant: hold serve's wait in the object until the stream grows (an interrupted wait keeps a call running there); send a wait for a name no append
// would take.
it.live.prop(
  "S8 a parked wait through the stub: it answers once its stream grows, woken through its reader with its recheck never reached, and appends to other streams never answer it; a wait its caller interrupts ends on the caller's side at once and leaves no call running in the Ledger object; a wait on a name no append would take sends no call",
  parkedTexture,
  ({ others, word }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const wire = yield* objectChannel(defaults);
        const ledger = yield* Effect.provide(Effect.service(RemoteLedger), stubOver(wire));
        const stream = `w/${word}`;

        yield* ledger.append(stream, EntryId.make("first"), { type: "T", body: {} });

        const waiting = yield* Effect.forkChild(ledger.wait(stream, Revision.make(1)));

        for (const n of Arr.range(1, others)) {
          yield* ledger.append(`${stream}/other`, EntryId.make(`o-${n}`), { type: "T", body: {} });
        }

        yield* Effect.sleep("20 millis");
        expect(waiting.pollUnsafe(), "still waiting after the other appends").toBeUndefined();
        expect(wire.running(), "no call is running in the object while it waits").toBe(0);
        yield* ledger.append(stream, EntryId.make("grown"), { type: "T", body: {} });
        expect(
          yield* Fiber.join(waiting).pipe(Effect.timeout("2 seconds")),
          "the answer, by a wake",
        ).toBe(2);

        const interrupted = yield* Effect.forkChild(ledger.wait(stream, Revision.make(99)));

        yield* Effect.sleep("20 millis");
        yield* Fiber.interrupt(interrupted);
        expect(interrupted.pollUnsafe()?._tag, "it ended on the caller's side at once").toBe(
          "Failure",
        );
        expect(wire.running(), "no call is left running in the object").toBe(0);

        const before = wire.reached.wait;
        const nowhere = yield* Effect.forkChild(ledger.wait("", Revision.make(0)));

        yield* Effect.sleep("50 millis");
        expect(
          wire.reached.wait - before,
          "a wait on a name no append would take sends no call",
        ).toBe(0);
        yield* Fiber.interrupt(nowhere);
      }),
    ),
  // 25, not 100: each run waits on the live clock, about 0.1 s a run.
  draw({ fast: 3, full: 25 }, 120_000),
);

// ---- S9: chunk edges of a byte body

// S9. Plant: decode each chunk with its own `new TextDecoder().decode(chunk)` (a cut inside a character turns it into U+FFFD, so an entry changes); parse
// each chunk as one line (a line cut in two is no JSON).
it.effect.prop(
  "S9 a read and a list give the same values, and end the same way, whatever the chunk edges of the body: a line cut in two, many lines in one chunk, a character of 2, 3 or 4 bytes cut inside, one byte a chunk, and the whole body as one chunk",
  { texture: answerTexture, cuts: cutTexture },
  ({ texture, cuts }) =>
    Effect.gen(function* () {
      const wire = yield* channel(NO_OBJECT);
      const ledger = yield* remoteOver(wire);

      for (const end of ["nothing", "StorageFailed"] as const) {
        const lines = wideLines(texture, end);
        const kind = end === "nothing" ? "ok" : end;

        for (const way of CUT_WAYS) {
          wire.answer("read", {
            kind: "chunks",
            chunks: chunked(bodyBytes(lines.read), way, cuts),
          });
          wire.answer("streams", {
            kind: "chunks",
            chunks: chunked(bodyBytes(lines.streams), way, cuts),
          });

          const read = yield* collected(ledger.read("ci/requests", Revision.make(0)));
          const listed = yield* collected(ledger.streams("s/"));

          expect(read.seen, `a read cut ${way}, ending with ${end}: every entry`).toEqual(
            wideEntries(texture),
          );
          expect(answerKind(read.exit), `a read cut ${way}, ending with ${end}`).toBe(kind);
          expect(listed.seen, `a list cut ${way}, ending with ${end}: every name`).toEqual(
            wideNames(texture),
          );
          expect(answerKind(listed.exit), `a list cut ${way}, ending with ${end}`).toBe(kind);
        }
      }
    }),
  draw({ fast: 10, full: 200 }, 120_000),
);

// ---- S10: a reader that stops early

// S10. Plant: drop the byte stream's `cancel` in `internal/lines.ts` (the object's stream is never freed, so its span never ends); read with
// `releaseLockOnEnd` in the stub (the body is never cancelled).
it.effect.prop(
  "S10 a read or a list whose caller stops before the stream ends frees the Ledger object's stream: once the caller has taken its values and stopped, the object's own ledger.read or ledger.streams span has ended",
  { count: between(1, 8), stop: between(1, 8), word: textBetween(NAME_CHARS, 1, 10) },
  ({ count, stop, word }) =>
    Effect.gen(function* () {
      const watch = yield* watching;
      // At least one value, and at most every one: either way the caller stops before the end, so the object's stream is still open then.
      const taken = 1 + ((stop - 1) % count);

      yield* Effect.scoped(
        Effect.gen(function* () {
          const wire = yield* objectChannel(defaults);
          const ledger = yield* remoteOver(wire);
          const stream = `ci/${word}`;
          const objectSpans = (name: string) =>
            watch.spans.filter((span) => span.name === name && span.kind !== "client");

          for (const at of Arr.range(1, count)) {
            yield* ledger.append(stream, EntryId.make(`${word}-${at}`), { type: "T", body: {} });
            yield* ledger.append(`${stream}/${at}`, EntryId.make(`${word}-${at}`), {
              type: "T",
              body: {},
            });
          }

          for (const [label, name, firstValues] of [
            [
              "a read",
              "ledger.read",
              Stream.runCollect(Stream.take(ledger.read(stream, Revision.make(0)), taken)),
            ],
            [
              "a list",
              "ledger.streams",
              Stream.runCollect(Stream.take(ledger.streams(`${stream}/`), taken)),
            ],
          ] as const) {
            const before = objectSpans(name).length;
            const seen: ReadonlyArray<unknown> = yield* firstValues;

            expect(seen.length, `${label}: the caller took ${taken} of ${count}`).toBe(taken);
            expect(
              objectSpans(name)
                .slice(before)
                .map((span) => span.status._tag),
              `${label} stopped after ${taken} of ${count}: the object's stream is freed`,
            ).toEqual(["Ended"]);
          }
        }),
      ).pipe(Effect.withTracer(watch.tracer));
    }),
  draw({ fast: 5, full: 100 }, 120_000),
);
