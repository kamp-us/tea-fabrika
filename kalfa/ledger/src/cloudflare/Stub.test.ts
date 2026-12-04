// S1 to S8, the stub's laws on the channel (ticket 2088): `stub` over `Channel.test-support.ts`, an object call as Alchemy makes one, to a Ledger object on
// the stand-in storage, or to answers a law puts in its place. They run in Node on every pull request; the real object call runs the same stub in
// `Laws.integration.test.ts`. Since ticket 2089 a wait the object parks is woken through the channel's readers: S1 is K1, the wait laws with only a wake
// to end a wait, and S8 is a parked wait's life through the stub.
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
  Stream,
} from "effect";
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
  SEED,
  sendRaw,
  shapes,
  shapeTexture,
  spanText,
  takeRaw,
  textBetween,
  watching,
} from "../Ledger.test-support.ts";
import { RemoteLedger } from "../Ledger.ts";
import * as LedgerTest from "../LedgerTest.ts";
import * as MemoryLedger from "../MemoryLedger.ts";
import { defaults, type Settings } from "../Settings.ts";
import { BAD_PREFIXES, listRaw, LONE_PREFIXES } from "../Streams.test-support.ts";
import { letOthersRun, waitRaw } from "../Wait.test-support.ts";
import {
  answerTexture,
  appendAnswers,
  appended,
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
import * as LedgerObject from "./LedgerObject.ts";
import { objectServices, standInScoped } from "./Storage.test-support.ts";
import { stub } from "./Stub.ts";

/** The runs of the drawn laws here. */
const run = (runs: number) => ({ arbitrary: { runs, seed: SEED }, timeout: 120_000 });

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
      LedgerObject.layer(settings).pipe(Layer.provide(objectServices(standIn, world.waker))),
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

/** Calls no law reaches: every answer a law of (a) to (c) reads is one it put in the object's place. */
const NO_OBJECT: LedgerObject.Calls = {
  append: () => Effect.die(new Error("no object")),
  read: () => Stream.die(new Error("no object")),
  wait: () => Effect.die(new Error("no object")),
  streams: () => Stream.die(new Error("no object")),
};

// ---- S1 and K1: the suites through the stub

// S1. Plant: send the caller's entry as it came (a body with a function rejects the clone: Unreachable, not BadEntry, in the suite's guard laws); decode a
// line's `arrivedAt` as text.
// K1. Plant: the stub ignores `reader.next` and waits only for its recheck (W2's waits never answer: the law's timeout fires).
const throughStub: LedgerTest.RemoteSubject<StorageFailed> = {
  ledger: (settings) => Layer.unwrap(Effect.map(objectChannel(settings), (wire) => stubOver(wire))),
};
const suiteOptions = { runs: 100, timeout: 120_000 };

LedgerTest.suite("S1 the stub over an object call", throughStub, suiteOptions);
LedgerTest.waits(
  "K1 the stub over an object call, woken through its reader, with a recheck of 1 hour",
  throughStub,
  suiteOptions,
);
LedgerTest.streams("S1 the stub over an object call", throughStub, suiteOptions);

// ---- S2: every answer the wire can carry

/** Every value a read or a list gave before it ended, and how it ended, as the laws compare them. */
const collected = <A, E>(stream: Stream.Stream<A, E>) =>
  Effect.gen(function* () {
    const seen: Array<A> = [];
    const exit = yield* Effect.exit(Stream.runForEach(stream, (value) => Effect.sync(() => seen.push(value))));

    return { seen, exit };
  });

/** Whether an error's hidden cause is empty, as a failure that crossed the wire must be. */
const emptyCause = (exit: Exit.Exit<unknown, unknown>): boolean => {
  const error = Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined;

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

        const exit = yield* Effect.exit(ledger.append("ci/requests", EntryId.make("x"), { type: "T", body: {} }));

        expect(comparedAnswer(exit), `${answer.id}: what the stub answered`).toBe(comparedAnswer(answer.value));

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

        expect(read.seen, `a read that ends with ${end}: every entry first`).toEqual(entriesOf(texture));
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

      expect(yield* ledger.wait("ci/requests", Revision.make(0)), "the wait's answer").toBe(texture.revision);
      expect(wire.reached.wait - before, "one call per parked answer, and one ready").toBe(texture.nones + 1);
    }),
  run(200),
);

// ---- S3: answers that do not decode

// S3. Plant: `Effect.orDie` on the decode (as Effect RPC's client); map a decode error to Unreachable.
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
          append: yield* Effect.exit(ledger.append("ci/requests", EntryId.make("x"), { type: "T", body: {} })),
          wait: yield* Effect.exit(ledger.wait("ci/requests", Revision.make(0))),
          read: (yield* collected(ledger.read("ci/requests", Revision.make(0)))).exit,
          streams: (yield* collected(ledger.streams(""))).exit,
        };

        for (const [call, exit] of Object.entries<Exit.Exit<unknown, unknown>>(exits)) {
          expect(answerKind(exit), `${junk.id}, a ${call}`).toBe("BadRow");
          expect(
            Exit.isFailure(exit) &&
              Predicate.hasProperty(Option.getOrUndefined(Cause.findErrorOption(exit.cause)), "cause"),
            `${junk.id}, a ${call}: a hidden cause`,
          ).toBe(true);
        }
      }

      for (const junk of junkLines(texture)) {
        wire.answer("read", { kind: "lines", lines: junk.value, ending: "end" });

        expect(answerKind((yield* collected(ledger.read("ci/requests", Revision.make(0)))).exit), junk.id).toBe(
          "BadRow",
        );
      }
    }),
  run(200),
);

// ---- S4: a call that breaks on its way

// S4. Plant: map RpcCallError to BadRow; drop the lines before the break.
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
        answerKind(yield* Effect.exit(ledger.append("s", EntryId.make("x"), { type: "T", body: {} }))),
        "an append",
      ).toBe("Unreachable");
      expect(answerKind((yield* collected(ledger.read("s", Revision.make(0)))).exit), "a read").toBe("Unreachable");
      expect(answerKind(yield* Effect.exit(ledger.wait("s", Revision.make(0)))), "a wait").toBe("Unreachable");
      expect(answerKind((yield* collected(ledger.streams(""))).exit), "a list").toBe("Unreachable");

      const lines = readLines({ ...texture, entries: cut }, "nothing");
      const names = nameLines({ ...texture, entries: cut }, "nothing");

      for (const [then, kind] of [
        ["break", "Unreachable"],
        ["marker", "Unreachable"],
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
        expect(listed.seen.length, `a list with ${cut} lines, then ${then}: the names first`).toBe(cut);
      }
    }),
  run(100),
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
const spoken = (exit: Exit.Exit<unknown, unknown>): string => `${answerKind(exit)} ${defectText(exit) ?? ""}`;

// S5. Plant: check only the stream and the id on the caller's side (a body with a function reaches the clone); give `types` its own message on the stub.
it.effect.prop(
  "S5 input past the types gets, through the stub, what it gets from the memory ledger, the same refusal with the same part or a defect with the same message, and the object call sees no call",
  { texture: shapeTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const wire = yield* channel(NO_OBJECT);
      const ledger = yield* remoteOver(wire);
      const memory = yield* Effect.provide(Effect.service(RemoteLedger), MemoryLedger.layer(defaults));

      for (const shape of shapes(texture)) {
        const call = { stream: shape.stream, id: shape.entryId, entry: shape.entry, options: shape.options };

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
        expect(yield* takeRaw(ledger, { stream, after: 0 }), `a read of ${JSON.stringify(stream)}`).toEqual([]);

        const waiting = yield* Effect.forkChild(ledger.wait(stream, Revision.make(0)));

        yield* letOthersRun;
        expect(waiting.pollUnsafe(), `a wait on ${JSON.stringify(stream)} waits`).toBeUndefined();
        yield* Fiber.interrupt(waiting);
      }

      expect(wire.reached, "the object call saw no call").toEqual({ append: 0, read: 0, wait: 0, streams: 0 });
    }),
  run(200),
);

// ---- S6: two callers at one head

/** What (e) draws: the entries the stream holds first, and whether the two callers send one id and entry (a resend) or two. */
const twoTexture = Arbitrary.all({ history: between(0, 3), same: between(0, 1), word: textBetween(NAME_CHARS, 1, 10) });

// S6. Plant: decide the conflict on the caller's side from a read made before (both are placed); answer a refusal through Alchemy's envelope.
it.effect.prop(
  "S6 two callers at one head, through two stubs at once with the same expectedRevision: exactly one gets Placed and the other RevisionConflict with the expected revision and the head after the winner, unless both sent the same id and entry, when both get the first Placed; never Unreachable or BadRow",
  { texture: twoTexture },
  ({ texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const standIn = yield* standInScoped();
        const object = yield* Layer.build(LedgerObject.layer(defaults).pipe(Layer.provide(objectServices(standIn))));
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
            Effect.exit(ledger.append(stream, EntryId.make(Arr.getUnsafe(ids, at)), entry, { expectedRevision: head })),
          { concurrency: "unbounded" },
        );
        const kinds = exits.map(answerKind).toSorted();

        if (texture.same === 1) {
          expect(kinds, "a resend: both get the first Placed").toEqual(["placed", "placed"]);
          expect(answered(Arr.getUnsafe(exits, 0)), "the same Placed").toBe(answered(Arr.getUnsafe(exits, 1)));
        } else {
          expect(kinds, "one Placed, one RevisionConflict").toEqual(["RevisionConflict", "placed"]);

          const conflict = exits.map(answered).find((each) => each.includes("RevisionConflict"));

          expect(conflict, "the conflict names the expected revision and the head after the winner").toBe(
            said.conflict(texture.history, texture.history + 1),
          );
        }
      }),
    ),
  run(200),
);

// ---- S7: the stub's spans

/** The span attributes every stub span has. */
const rpcOf = (call: string) => ({
  "rpc.system.name": "workers_rpc",
  "rpc.method": `Ledger/${call}`,
  "server.address": NAME,
});

/** What S7 draws: a word every name it sends is made of, so a span that holds a name shows it. */
const spanTexture = { word: textBetween(NAME_CHARS, 8, 16), texture: answerTexture };

// S7. Plant: put the stream name on the stub's span; end the read's span when the first line arrives; make one span per wait call.
it.effect.prop(
  "S7 each stub call ends exactly one span, ledger.<call>, of kind client, with rpc.system.name, rpc.method and server.address, error.type set exactly when it failed (_OTHER for a defect), the Ledger object's own span its child; a read's span ends when its stream ends, a wait's covers every call it made, parked ones included, and no stub span holds a stream, id, type, body or metadata",
  spanTexture,
  ({ word, texture }) =>
    Effect.gen(function* () {
      const watch = yield* watching;

      yield* Effect.scoped(
        Effect.gen(function* () {
          const wire = yield* objectChannel(defaults);
          const ledger = yield* remoteOver(wire);
          const stream = `ci/${word}-stream`;
          const entry = { type: `${word}Type`, body: { note: `${word}-body` }, metadata: { slot: `${word}-slot` } };
          const clientSpans = (name: string) =>
            watch.spans.filter((span) => span.name === name && span.kind === "client");
          const lastClient = (name: string) => clientSpans(name).at(-1);

          const expectSpan = (label: string, call: string, errorType: string | undefined) => {
            const span = lastClient(`ledger.${call}`);

            expect(span?.status._tag, `${label}: its span ended`).toBe("Ended");
            expect(
              Object.fromEntries(Object.keys(rpcOf(call)).map((key) => [key, span?.attributes.get(key)])),
              `${label}: the span's RPC names`,
            ).toEqual(rpcOf(call));
            expect(span?.attributes.get("error.type"), `${label}: error.type`).toBe(errorType);
          };

          // A kept append, and the object's own span its child.
          yield* ledger.append(stream, EntryId.make(`${word}-id`), entry);
          expectSpan("a kept append", "append", undefined);

          const parent = lastClient("ledger.append");
          const inner = watch.spans.filter((span) => span.name === "ledger.append" && span.kind !== "client");

          expect(
            inner.some((span) => Option.getOrUndefined(span.parent)?.spanId === parent?.spanId),
            "the Ledger object's ledger.append span is the stub span's child",
          ).toBe(true);

          // A refusal the stub makes, one the object makes, a call that never arrived, and a defect.
          yield* Effect.exit(sendRaw(ledger, { stream, id: `${word}-x`, entry: { type: "T", body: () => word } }));
          expectSpan("a refused body", "append", "BadEntry");
          yield* Effect.exit(ledger.append(stream, EntryId.make(`${word}-id`), { type: "Other", body: {} }));
          expectSpan("a reused id", "append", "IdReused");
          wire.answer("append", { kind: "reject" });
          yield* Effect.exit(ledger.append(stream, EntryId.make(`${word}-y`), entry));
          expectSpan("a call that never arrived", "append", "Unreachable");
          wire.answer("append", { kind: "value", value: appended(Exit.die(new Error("the ledger died"))) });
          yield* Effect.exit(ledger.append(stream, EntryId.make(`${word}-z`), entry));
          expectSpan("a defect", "append", "_OTHER");

          // A read: its span is open while its lines come, and ends with the stream.
          const before = clientSpans("ledger.read").length;
          const open: Array<string> = [];

          yield* Stream.runForEach(ledger.read(stream, Revision.make(0)), () =>
            Effect.sync(() => {
              open.push(clientSpans("ledger.read").at(-1)?.status._tag ?? "none");
            }),
          );
          expect(open, "the read's span is open while its lines come").toEqual(["Started"]);
          expect(clientSpans("ledger.read").length - before, "one read, one span").toBe(1);
          expectSpan("a read", "read", undefined);

          // A wait over three calls, two of them parked: one span.
          for (const turn of waitTurns({ ...texture, nones: 2 })) {
            wire.answer("wait", { kind: "value", value: turn });
          }

          const waitsBefore = clientSpans("ledger.wait").length;

          yield* ledger.wait(stream, Revision.make(0));
          expect(clientSpans("ledger.wait").length - waitsBefore, "a wait of three calls, one span").toBe(1);
          expectSpan("a wait", "wait", undefined);

          yield* Stream.runCollect(ledger.streams("ci/"));
          expectSpan("a list", "streams", undefined);

          const texts = watch.spans.filter((span) => span.kind === "client").map(spanText);

          expect(
            texts.filter((text) => text.includes(word)),
            "no stub span holds a stream, id, type, body or metadata",
          ).toEqual([]);
        }),
      ).pipe(Effect.withTracer(watch.tracer));
    }),
  run(50),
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
        expect(yield* Fiber.join(waiting).pipe(Effect.timeout("2 seconds")), "the answer, by a wake").toBe(2);

        const interrupted = yield* Effect.forkChild(ledger.wait(stream, Revision.make(99)));

        yield* Effect.sleep("20 millis");
        yield* Fiber.interrupt(interrupted);
        expect(interrupted.pollUnsafe()?._tag, "it ended on the caller's side at once").toBe("Failure");
        expect(wire.running(), "no call is left running in the object").toBe(0);

        const before = wire.reached.wait;
        const nowhere = yield* Effect.forkChild(ledger.wait("", Revision.make(0)));

        yield* Effect.sleep("50 millis");
        expect(wire.reached.wait - before, "a wait on a name no append would take sends no call").toBe(0);
        yield* Fiber.interrupt(nowhere);
      }),
    ),
  // 25, not 100: each run waits on the live clock, about 0.1 s a run.
  run(25),
);
