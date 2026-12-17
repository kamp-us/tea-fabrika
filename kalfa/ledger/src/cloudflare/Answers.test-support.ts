// The answers the stub's laws hand it across the channel (tickets 2088 and 3221): (a) every answer the wire can carry, written by the wire's own schemas
// from drawn values, (b) answers that do not decode, each built by hand from an encoded (a) value and broken at one place past every check before it, and
// (j) a body of (a)'s lines cut into chunks at every kind of edge. Each law applies, to each drawn value, one value made for every class, so every class is
// reached in every run.
import {
  Arbitrary,
  Array as Arr,
  Cause,
  Exit,
  Option,
  Predicate,
  Redacted,
  Result,
  Schema,
} from "effect";

import { type Entry, Placed, Position, Revision } from "../Entry.ts";
import { EntryId } from "../EntryId.ts";
import * as Errors from "../Errors.ts";
import { between, NAME_CHARS, secretTexture, textBetween } from "../Ledger.test-support.ts";
import { Appended, Line, Name, Waited } from "./internal/wire.ts";

/** One answer of a class, by its name. */
interface Drawn<A> {
  readonly id: string;
  readonly value: A;
}

/** The parts a `BadEntry` names. */
const PARTS = ["stream", "id", "entry", "type", "body", "metadata", "expectedRevision"] as const;

/** What (a) draws once. */
export const answerTexture = Arbitrary.all({
  revision: between(1, 1_000_000),
  position: between(1, 1_000_000),
  bytes: between(2, 4_000_000),
  limit: between(1, 2_000_000),
  word: textBetween(NAME_CHARS, 1, 12),
  secret: secretTexture,
  entries: between(0, 20),
  nones: between(1, 3),
});

type AnswerTexture = typeof answerTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** The secret a failure's cause holds: it must never cross. */
const secretOf = (texture: AnswerTexture): string =>
  `${texture.secret.core}${texture.secret.tail.join("")}`;

/** Each failure, with the secret as its hidden cause. */
const failures = (texture: AnswerTexture): ReadonlyArray<Errors.Failure> => {
  const cause = Redacted.make(new Error(`storage said ${secretOf(texture)}`));

  return [
    new Errors.Unreachable({ cause }),
    new Errors.BadRow({ cause }),
    new Errors.StorageFailed({ cause }),
  ];
};

/** (a) for an append: a `Placed`, each refusal (a `BadEntry` for each part), each failure, and a defect. */
export const appendAnswers = (
  texture: AnswerTexture,
): ReadonlyArray<Drawn<Exit.Exit<Placed, Errors.Refusal | Errors.Failure>>> => [
  {
    id: "a Placed",
    value: Exit.succeed(
      Placed.make({
        revision: Revision.make(texture.revision),
        position: Position.make(texture.position),
      }),
    ),
  },
  ...PARTS.map((part) => ({
    id: `BadEntry ${part}`,
    value: Exit.fail(new Errors.BadEntry({ part })),
  })),
  { id: "IdReused", value: Exit.fail(new Errors.IdReused({})) },
  {
    id: "TooBig",
    value: Exit.fail(new Errors.TooBig({ bytes: texture.bytes, limit: texture.limit })),
  },
  {
    id: "AdmissionRefused",
    value: Exit.fail(
      new Errors.AdmissionRefused({
        admission: `@app/${texture.word}`,
        reason: `no ${texture.word}`,
      }),
    ),
  },
  {
    id: "RevisionConflict",
    value: Exit.fail(
      new Errors.RevisionConflict({
        expected: Revision.make(texture.revision - 1),
        actual: Revision.make(texture.revision),
      }),
    ),
  },
  ...failures(texture).map((failure) => ({ id: failure._tag, value: Exit.fail(failure) })),
  { id: "a defect", value: Exit.die(new Error(`the ledger died: ${texture.word}`)) },
];

/** The entries a read of (a) gives: `count` of them, on one stream, as the wire carries them. */
export const entriesOf = (texture: AnswerTexture): ReadonlyArray<Entry> =>
  Array.from({ length: texture.entries }, (_, index) => index + 1).map((at) => ({
    id: EntryId.make(`e-${at}-${texture.word}`),
    stream: "ci/requests",
    revision: Revision.make(at),
    position: Position.make(at * 2),
    arrivedAt: 1_000 + at,
    type: at % 2 === 0 ? "Requested" : texture.word,
    body: { at, word: texture.word, list: [at, null, true] },
    metadata: at % 3 === 0 ? {} : { slot: texture.word },
  }));

/** How a read or a list of (a) ends: nothing more, a failure line, or a defect line. */
export const ENDS = ["nothing", "Unreachable", "BadRow", "StorageFailed", "a defect"] as const;

type End = (typeof ENDS)[number];

const endOf = (texture: AnswerTexture, end: End): Exit.Exit<never, Errors.Failure> | undefined => {
  const failure = failures(texture).find((each) => each._tag === end);

  return end === "nothing"
    ? undefined
    : failure === undefined
      ? Exit.die(new Error(`the read died: ${texture.word}`))
      : Exit.fail(failure);
};

const encodeAppended = Schema.encodeSync(Appended);

const encodeLine = Schema.encodeSync(Line);

const encodeName = Schema.encodeSync(Name);

const encodeWaited = Schema.encodeSync(Waited);

/** An append's answer as the wire writes it. */
export const appended = (exit: Exit.Exit<Placed, Errors.Refusal | Errors.Failure>): unknown =>
  encodeAppended(exit);

/** A read's lines as the wire writes them: each entry, then the end. */
export const readLines = (texture: AnswerTexture, end: End): ReadonlyArray<unknown> => {
  const last = endOf(texture, end);

  return [
    ...entriesOf(texture).map((entry) => encodeLine(Exit.succeed(entry))),
    ...(last === undefined ? [] : [encodeLine(last)]),
  ];
};

/** A list's lines as the wire writes them: a name per entry's id, then the end. */
export const nameLines = (texture: AnswerTexture, end: End): ReadonlyArray<unknown> => {
  const last = endOf(texture, end);

  return [
    ...entriesOf(texture).map((entry) => encodeName(Exit.succeed(`s/${entry.id}`))),
    ...(last === undefined ? [] : [encodeName(last)]),
  ];
};

/** A wait's answers as the wire writes them: `nones` parked answers, then the revision, ready. */
export const waitTurns = (texture: AnswerTexture): ReadonlyArray<unknown> => [
  ...Arr.range(1, texture.nones).map(() => encodeWaited(Exit.succeed({ _tag: "Parked" } as const))),
  encodeWaited(Exit.succeed({ _tag: "Ready", revision: Revision.make(texture.revision) } as const)),
];

/** An answer as the laws compare it: a success's value, an error's tag and fields with no cause, or a defect's message. */
export const comparedAnswer = (exit: Exit.Exit<unknown, unknown>): string => {
  if (Exit.isSuccess(exit)) {
    return `ok ${JSON.stringify(exit.value)}`;
  }

  const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));

  if (Predicate.hasProperty(error, "_tag")) {
    return `${String(error._tag)} ${JSON.stringify(Object.fromEntries(Object.entries(error).filter(([key]) => key !== "cause")))}`;
  }

  const defect = Cause.findDefect(exit.cause);

  return `defect ${Result.isSuccess(defect) && defect.success instanceof Error ? defect.success.message : "?"}`;
};

// ---- (b): answers that do not decode

/** (b) for an append: each passes every check before the one it breaks. */
export const junkAppends = (texture: AnswerTexture): ReadonlyArray<Drawn<unknown>> => {
  const placed = {
    _tag: "Success",
    value: { _tag: "Placed", revision: texture.revision, position: texture.position },
  };
  const conflict = {
    _tag: "Failure",
    cause: [
      {
        _tag: "Fail",
        error: {
          _tag: "RevisionConflict",
          expected: texture.revision - 1,
          actual: texture.revision,
        },
      },
    ],
  };

  return [
    { id: "not an object", value: texture.revision },
    { id: "an object with no _tag", value: { value: placed.value } },
    { id: "an Exit tag that is neither", value: { ...placed, _tag: "Maybe" } },
    {
      id: "a Placed with revision -1",
      value: { ...placed, value: { ...placed.value, revision: -1 } },
    },
    {
      id: "a Placed with revision 1.5",
      value: { ...placed, value: { ...placed.value, revision: 1.5 } },
    },
    {
      id: "an error with a tag outside the union",
      value: { ...conflict, cause: [{ _tag: "Fail", error: { _tag: "NoSuchError" } }] },
    },
    {
      id: "a RevisionConflict with no actual",
      value: {
        ...conflict,
        cause: [{ _tag: "Fail", error: { _tag: "RevisionConflict", expected: texture.revision } }],
      },
    },
    { id: "a cause that is no cause", value: { _tag: "Failure", cause: { _tag: "Die" } } },
    // Causes that decode but no call of the Ledger object can answer: each call answers one error of its union, or one defect.
    { id: "a failure with an empty cause", value: { _tag: "Failure", cause: [] } },
    {
      id: "a failure that is only an interrupt",
      value: { _tag: "Failure", cause: [{ _tag: "Interrupt", fiberId: 7 }] },
    },
    {
      id: "a failure with two errors",
      value: { _tag: "Failure", cause: [unreachable, unreachable] },
    },
    {
      id: "a failure with an error and a defect",
      value: { _tag: "Failure", cause: [unreachable, died] },
    },
    {
      id: "a failure with an error and an interrupt",
      value: { _tag: "Failure", cause: [unreachable, { _tag: "Interrupt", fiberId: 7 }] },
    },
  ];
};

/** One error every call's union holds, as the wire writes it. */
const unreachable = { _tag: "Fail", error: { _tag: "Unreachable", cause: "<redacted>" } };

/** One defect, as the wire writes it. */
const died = { _tag: "Die", defect: { name: "Error", message: "the ledger died" } };

/** (b) for a read: a line whose entry has an empty type, or an id that is no `EntryId`. */
export const junkLines = (texture: AnswerTexture): ReadonlyArray<Drawn<ReadonlyArray<unknown>>> => {
  const [entry] = entriesOf({ ...texture, entries: 1 });

  return [
    {
      id: "an entry with an empty type",
      value: [{ _tag: "Success", value: { ...entry, type: "" } }],
    },
    { id: "an entry whose id is no id", value: [{ _tag: "Success", value: { ...entry, id: "" } }] },
    { id: "a line that is no Exit", value: [{ entry }] },
  ];
};

// ---- (j): chunk edges of a byte body

/** Text of every UTF-8 width, 1, 2, 3 and 4 bytes, so a cut can fall inside each kind of character. */
const WIDE = "aé€😀";

/** The most entries S9 reads: a body cut at every byte is read one byte a pull. */
const WIDE_ENTRIES = 6;

/** (a)'s entries with text of every UTF-8 width in their body and metadata, at most `WIDE_ENTRIES` of them. */
export const wideEntries = (texture: AnswerTexture): ReadonlyArray<Entry> =>
  entriesOf({ ...texture, entries: Math.min(texture.entries, WIDE_ENTRIES) }).map((entry) => ({
    ...entry,
    body: { wide: `${WIDE}${texture.word}${WIDE}`, at: entry.revision },
    metadata: { slot: `${texture.word}${WIDE}` },
  }));

/** The names a list of `wideEntries` gives: one per entry, each with text of every UTF-8 width. */
export const wideNames = (texture: AnswerTexture): ReadonlyArray<string> =>
  wideEntries(texture).map((entry) => `s/${WIDE}${entry.id}`);

/** A read's lines of `wideEntries` and a list's of `wideNames`, as the wire writes them, each then ending with `end`. */
export const wideLines = (texture: AnswerTexture, end: End) => {
  const last = endOf(texture, end);
  const ending = (encode: (exit: Exit.Exit<never, Errors.Failure>) => unknown) =>
    last === undefined ? [] : [encode(last)];

  return {
    read: [
      ...wideEntries(texture).map((entry) => encodeLine(Exit.succeed(entry))),
      ...ending(encodeLine),
    ],
    streams: [
      ...wideNames(texture).map((name) => encodeName(Exit.succeed(name))),
      ...ending(encodeName),
    ],
  };
};

const encoder = new TextEncoder();

/** A body of JSON lines as the object writes it: each line's JSON and a newline, as bytes. */
export const bodyBytes = (lines: ReadonlyArray<unknown>): Uint8Array =>
  encoder.encode(lines.map((line) => `${JSON.stringify(line)}\n`).join(""));

/** The ways a body is cut into chunks: at drawn offsets, at every byte, not at all, and before each byte inside a character of 2 to 4 bytes. */
export const CUT_WAYS = ["drawn", "every byte", "whole", "inside each wide character"] as const;

/** What (j) draws: where the drawn cuts fall, each a fraction of the body's length in millionths. */
export const cutTexture = Arbitrary.array(between(0, 999_999), { minLength: 1, maxLength: 12 });

/** `bytes` cut into chunks the `way` says, in order, so that the chunks joined are `bytes` again. */
export const chunked = (
  bytes: Uint8Array,
  way: (typeof CUT_WAYS)[number],
  cuts: ReadonlyArray<number>,
): ReadonlyArray<Uint8Array> => {
  const offsets = (() => {
    switch (way) {
      case "drawn":
        return cuts.map((cut) => Math.floor((cut / 1_000_000) * bytes.length));
      case "every byte":
        return Arr.range(1, bytes.length);
      case "whole":
        return [];
      case "inside each wide character":
        // A byte 0b10xxxxxx continues a character: cutting before it splits that character.
        return Arr.range(0, bytes.length - 1).filter(
          (at) => ((bytes[at] ?? 0) & 0b1100_0000) === 0b1000_0000,
        );
    }
  })();
  const edges = [
    ...new Set([0, ...offsets.filter((at) => at > 0 && at < bytes.length), bytes.length]),
  ].toSorted((a, b) => a - b);

  return edges.slice(1).map((end, at) => bytes.slice(edges[at], end));
};
