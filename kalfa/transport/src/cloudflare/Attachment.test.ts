// W1 and W2: kalfa's one wrapper of a held socket (ticket 3222). `attach` turns the platform's four raw calls into Effects, and every
// attachment failure is kalfa's own `AttachmentError` with the reason of the step that refused it. The laws run the wrapper over a held socket
// written here: a plain object with the platform's four synchronous calls, keeping a clone of what it is given, as the platform does.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Cause, Effect, Exit, Option, Predicate, Schema } from "effect";

import { between, SEED, wellFormedText, word } from "../Transport.test-support.ts";
import type { HeldSocket } from "./Hibernation.ts";
import { attach, AttachmentError } from "./internal/attachment.ts";

/** The most bytes of JSON text, in UTF-8, the platform keeps for one socket's attachment. */
const LIMIT = 16_384;

const encoder = new TextEncoder();

/** What a held socket is told to do on each of its calls. */
interface Faults {
  readonly sizeChecked?: boolean;
  readonly readThrows?: boolean;
  readonly sendThrows?: boolean;
}

/** A held socket as the platform gives one: four synchronous calls, a clone kept, and every call it is given recorded. */
const heldSocket = (faults: Faults = {}, start?: { readonly held: unknown }) => {
  let held: { readonly value: unknown } | undefined =
    start === undefined ? undefined : { value: start.held };
  const sent: Array<unknown> = [];
  const closed: Array<readonly [number, string]> = [];
  let writes = 0;

  const socket: HeldSocket = {
    send: (data) => {
      if (faults.sendThrows === true) {
        throw new TypeError("send() after the server sent its Close frame");
      }

      sent.push(data);
    },
    close: (code, reason) => {
      closed.push([code ?? -1, reason ?? "<none>"]);
    },
    serializeAttachment: (value: unknown) => {
      writes += 1;
      const clone: unknown = structuredClone(value);

      if (faults.sizeChecked === true && encoder.encode(JSON.stringify(clone)).length > LIMIT) {
        throw new RangeError(`an attachment holds at most ${LIMIT} bytes`);
      }

      held = { value: clone };
    },
    deserializeAttachment: () => {
      if (faults.readThrows === true) {
        throw new Error("the platform could not read the attachment");
      }

      return held === undefined ? null : structuredClone(held.value);
    },
  };

  return {
    socket,
    sent,
    closed,
    writes: () => writes,
    held: () => held?.value,
  };
};

/** A JSON value of class (v1): a word, a number, and a nested record of words. */
const jsonValue = Arbitrary.all({
  w: word,
  n: between(-1_000_000, 1_000_000),
  inner: word,
  other: word,
}).pipe(
  Arbitrary.map(({ w, n, inner, other }) => ({ w, n, nested: { inner, list: [inner, other] } })),
);

const attachments = Arbitrary.all({
  first: jsonValue,
  second: jsonValue,
  n: between(0, 1_000),
  text: word,
});

/** The failure of a run that must fail: a test that sees a success here is red. */
const failureOf = <A, E>(exit: Exit.Exit<A, E>): E | undefined =>
  Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined;

/** Holds that a refusal is kalfa's own error with the class's reason. */
const refusedWith = (
  exit: Exit.Exit<unknown, unknown>,
  reason: AttachmentError["reason"],
  name: string,
) => {
  const error = failureOf(exit);

  expect(Exit.isFailure(exit), `${name}: fails`).toBe(true);
  expect(Schema.is(AttachmentError)(error), `${name}: with kalfa's own AttachmentError`).toBe(true);
  expect(Predicate.isTagged(error, "AttachmentError"), `${name}: tagged AttachmentError`).toBe(
    true,
  );
  expect(
    Schema.is(AttachmentError)(error) ? error.reason : undefined,
    `${name}: whose reason is ${reason}`,
  ).toBe(reason);
};

// W1. Plant: read `null` as a value to decode (v4 red); map a `serializeAttachment` throw to `encode` (v3 red); fail with a plain `Error`
// (every refusal class red); read in `attach` instead of in the Effect (v1's read after write red).
it.effect.prop(
  "W1 property: over a held socket, a value that encodes and fits reads back equal and is read when the Effect runs, and each refusal (encode, write, missing, decode, read) is kalfa's AttachmentError with its reason, a failed write keeping the value before",
  { drawn: attachments },
  ({ drawn }) =>
    Effect.gen(function* () {
      // (v1) A JSON value reads back equal, and a read built before a second write and run after it sees the second write.
      const plain = heldSocket();
      const attached = attach(plain.socket);
      const early = attached.getAttachment(Schema.Json);

      yield* attached.setAttachment(Schema.Json, drawn.first);
      expect(yield* attached.getAttachment(Schema.Json), "v1: the value reads back equal").toEqual(
        drawn.first,
      );

      yield* attached.setAttachment(Schema.Json, drawn.second);
      expect(
        yield* early,
        "v1: a read built before a write and run after it sees that write",
      ).toEqual(drawn.second);
      expect(
        yield* attach(plain.socket).getAttachment(Schema.Json),
        "v1: a second wrapper of the same socket reads it",
      ).toEqual(drawn.second);

      // (v2) A value the write schema refuses stops at the encode: the held socket is never written and the value before stays.
      const writesBefore = plain.writes();
      refusedWith(
        yield* Effect.exit(attached.setAttachment(Schema.Int, drawn.n + 0.5)),
        "encode",
        "v2",
      );
      expect(plain.writes(), "v2: the held socket is not written").toBe(writesBefore);
      expect(plain.held(), "v2: the value before stays").toEqual(drawn.second);

      // (v3) A value that encodes, refused by the platform: one that cannot be cloned, and one too big.
      const cloneFails = heldSocket({ sizeChecked: true });
      const kept = attach(cloneFails.socket);
      yield* kept.setAttachment(Schema.Json, drawn.first);

      refusedWith(
        yield* Effect.exit(kept.setAttachment(Schema.Unknown, { call: () => drawn.text })),
        "write",
        "v3 a function inside",
      );
      expect(
        yield* kept.getAttachment(Schema.Json),
        "v3 a function inside: the value before stays",
      ).toEqual(drawn.first);

      refusedWith(
        yield* Effect.exit(kept.setAttachment(Schema.String, "x".repeat(LIMIT + 1 + drawn.n))),
        "write",
        "v3 too big",
      );
      expect(yield* kept.getAttachment(Schema.Json), "v3 too big: the value before stays").toEqual(
        drawn.first,
      );

      // (v4) Nothing to read: null, undefined, or never written.
      for (const [name, start] of [
        ["null", { held: null }],
        ["undefined", { held: undefined }],
        ["nothing", undefined],
      ] as const) {
        refusedWith(
          yield* Effect.exit(attach(heldSocket({}, start).socket).getAttachment(Schema.Json)),
          "missing",
          `v4 ${name}`,
        );
      }

      // (v5) A value held that the read schema refuses.
      refusedWith(
        yield* Effect.exit(
          attach(heldSocket({}, { held: drawn.text }).socket).getAttachment(Schema.Int),
        ),
        "decode",
        "v5",
      );

      // (v6) The platform's read throws.
      refusedWith(
        yield* Effect.exit(
          attach(heldSocket({ readThrows: true }, { held: drawn.first }).socket).getAttachment(
            Schema.Json,
          ),
        ),
        "read",
        "v6",
      );
    }),
  { arbitrary: { seed: SEED, runs: 100 } },
);

/** The generator of class (s): a frame as text or bytes, a close code (1000, or 3000 to 4999) and a reason. */
const sends = Arbitrary.all({
  text: wellFormedText,
  bytes: Arbitrary.array(between(0, 255), { maxLength: 24 }),
  asBytes: Arbitrary.schema(Schema.Boolean),
  code: between(2999, 4999).pipe(Arbitrary.map((code) => (code === 2999 ? 1000 : code))),
  reason: word,
});

// W2. Plant: wrap `send` in `Effect.try` (the defect check red); drop `reason` from `close` (the close call red).
it.effect.prop(
  "W2 property: send and close call the held socket once each with the same arguments, only when the Effect runs, and a send the platform throws on is a defect, not a failure",
  { drawn: sends },
  ({ drawn }) =>
    Effect.gen(function* () {
      const raw = heldSocket();
      const attached = attach(raw.socket);
      const data = drawn.asBytes ? Uint8Array.from(drawn.bytes) : drawn.text;

      const send = attached.send(data);
      const close = attached.close(drawn.code, drawn.reason);
      expect(
        [raw.sent.length, raw.closed.length],
        "nothing is called before the Effects run",
      ).toEqual([0, 0]);

      yield* send;
      yield* close;

      expect(raw.sent, "send: once, with the same data").toEqual([data]);
      expect(raw.closed, "close: once, with the same code and reason").toEqual([
        [drawn.code, drawn.reason],
      ]);

      const thrown = yield* Effect.exit(attach(heldSocket({ sendThrows: true }).socket).send(data));

      expect(Exit.isFailure(thrown), "a throwing send ends the Effect").toBe(true);
      expect(
        Exit.isFailure(thrown) && Cause.hasDies(thrown.cause) && !Cause.hasFails(thrown.cause),
        "as a defect, not a failure",
      ).toBe(true);
    }),
  { arbitrary: { seed: SEED, runs: 100 } },
);
