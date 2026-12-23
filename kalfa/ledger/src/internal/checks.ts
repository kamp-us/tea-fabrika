/**
 * What every provider of the Ledger decides the same way: the checks an append passes before anything is kept, and the decision on the stream it meets.
 *
 * **Details**
 *
 * `check` runs the first eight steps of an append, in order, and answers the first part that is wrong or the entry as a provider keeps it. `decide` runs
 * the last two: a resend, a reused id, a moved head, or the revision the entry is kept at. Both are pure and never throw, whatever they are given, so the
 * memory ledger, a SQLite one and a transaction call the same two and no provider writes the order again. The types of a call say what a caller may send;
 * `check` still reads each part as a caller from JavaScript may have written it, and refuses what the types forbid.
 */
import { Brand, Data, Equal, Inspectable, Option, Predicate, Result, Schema } from "effect";

import { Metadata, type NewEntry, type Placed, Revision } from "../Entry.ts";
import { EntryId } from "../EntryId.ts";
import { BadEntry, IdReused, RevisionConflict, TooBig } from "../Errors.ts";
import type { AppendOptions, ReadOptions, StepReadOptions } from "../Ledger.ts";
import type { Settings } from "../Settings.ts";

/** The JSON text of a body, which reads back as JSON: only the checks make one. */
export type BodyText = string & Brand.Brand<"@kalfa/ledger/BodyText">;

/** The JSON text of metadata, which reads back as a record of JSON: only the checks make one. */
export type MetadataText = string & Brand.Brand<"@kalfa/ledger/MetadataText">;

/** An entry that passed every check: what a provider keeps, its body and metadata as JSON text. */
export interface Checked {
  readonly stream: string;
  readonly id: EntryId;
  readonly type: string;
  readonly body: BodyText;
  readonly metadata: MetadataText;
  readonly bytes: number;
  readonly expected: Option.Option<Revision>;
}

const encoder = new TextEncoder();

const isId = Schema.is(EntryId);

const isJson = Schema.is(Schema.Json);

const isMetadata = Schema.is(Metadata);

const isRevision = Schema.is(Revision);

/**
 * A body read from text nobody has checked, as the wire's is, or a throw. An own `__proto__` key stays an own key, as it was sent.
 *
 * @category decoding
 */
export const parsed = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

/**
 * Metadata read from text nobody has checked, as the wire's is, or a throw.
 *
 * @category decoding
 */
export const parsedMetadata = Schema.decodeUnknownSync(Schema.fromJsonString(Metadata));

const readsBack =
  (read: (text: string) => Schema.Json) =>
  (text: string): boolean =>
    Result.isSuccess(Result.try(() => read(text)));

/*
 * The only makers of the two texts: each reads the text back in full before it is kept. The checks read the caller's value more than once and `JSON.stringify`
 * reads it again, so a getter or a `toJSON` that answers another value each time can pass the checks and still be written as text that is no record, and a raw
 * number (`JSON.rawJSON("1e999")`) passes as a record and is written as text that parses to Infinity. Such text would kill every later read of its stream, so
 * it is refused here.
 */
const asBody = Brand.make<BodyText>(readsBack(parsed));

const asMetadata = Brand.make<MetadataText>(readsBack(parsedMetadata));

/**
 * The body in text the checks made: a new copy each time. The text read back once, when it was made, so it is not checked again.
 *
 * @category decoding
 */
export const bodyOf = (text: BodyText): Schema.Json => JSON.parse(text);

/**
 * The metadata in text the checks made: a new copy each time, not checked again, as in `bodyOf`.
 *
 * @category decoding
 */
export const metadataOf = (text: MetadataText): Metadata => JSON.parse(text);

/**
 * A value as a guard's message shows it, whatever was sent: a record with no prototype, or one whose every read throws, still gives text. It never throws.
 *
 * @category checks
 */
export const shown = (value: unknown): string => {
  const text = Result.try(() => Inspectable.toStringUnknown(value));

  return Result.isSuccess(text) ? text.success : "a value that cannot be shown";
};

/** A lone surrogate: with the `u` flag a pair is one character, so only a half with no partner matches. */
const LONE_SURROGATE = /\p{Surrogate}/u;

/**
 * Text a store can keep: a string with no lone surrogate, the empty one too. A prefix of stream names is this.
 *
 * @category checks
 */
export const isText = (value: string): boolean =>
  Predicate.isString(value) && !LONE_SURROGATE.test(value);

/**
 * Text a store can keep that is not empty. A stream name and an entry type are this.
 *
 * @category checks
 */
export const isName = (value: string): boolean => isText(value) && value !== "";

/**
 * An entry id, read with `typeof` and a pattern alone: a value past the types whose every look throws is no id, and this never throws on it. A lookup by id
 * asks this first, so an id the append refuses finds nothing.
 *
 * @category checks
 */
export const isEntryId = (value: EntryId): boolean => isId(value);

const isStrings = Schema.is(Schema.Array(Schema.String));

/**
 * A list of names a read may be told as its `types`, empty or not. A list whose look throws, a Proxy past the types, is no list of names: this never throws.
 *
 * @category checks
 */
export const isNames = (value: ReadonlyArray<string>): boolean =>
  Result.getOrElse(
    Result.try(() => isStrings(value)),
    () => false,
  );

/** What a read says of options it cannot look at. */
const unreadable = (options: unknown): string =>
  `options must be a record a read can look at: got ${shown(options)}`;

/**
 * The `types` a read was told, read once, as a guard's message shows it on the way out: options whose read throws, a getter or a Proxy, are options that
 * are wrong, and the message names `options`. A step's read reads its options with `readStepOptions`, which answers the same message. It never throws.
 *
 * @category checks
 */
const readTypes = (options: ReadOptions | undefined): Result.Result<ReadOptions["types"], string> =>
  Result.mapError(
    Result.try(() => options?.types),
    () => unreadable(options),
  );

/** What a step's read was told, each part read once and not yet checked. */
export interface StepAsked {
  readonly types: StepReadOptions["types"];
  readonly limit: StepReadOptions["limit"];
}

/**
 * The `types` and the `limit` a step's read was told, read once, in one look: options whose read throws, a getter or a Proxy, are options that are wrong,
 * and the message names `options`, whichever part threw. It never throws.
 *
 * @category checks
 */
export const readStepOptions = (
  options: StepReadOptions | undefined,
): Result.Result<StepAsked, string> =>
  Result.mapError(
    Result.try(() => ({ types: options?.types, limit: options?.limit })),
    () => unreadable(options),
  );

/**
 * What a step's read says of a `limit` sent past the types that is no whole number from 1, or nothing when it is one or left out.
 *
 * @category checks
 */
export const badLimit = (limit: StepReadOptions["limit"]): Option.Option<string> =>
  limit === undefined || (Number.isSafeInteger(limit) && limit >= 1)
    ? Option.none()
    : Option.some(`limit must be a whole number from 1: got ${shown(limit)}`);

/**
 * What a read, a wait or a step's read says of an `after` sent past the types that is no revision, or nothing when it is one. The Ledger and the stub both ask
 * this, so the two give one text.
 *
 * @category checks
 */
export const badAfter = (after: Revision): Option.Option<string> =>
  isRevision(after)
    ? Option.none()
    : Option.some("after must be a revision, a whole number from 0");

/**
 * The `types` a plain read was told, read once and checked: options that cannot be read, or types that are no list of names, fail with the text a read dies
 * with. An empty list passes: a read answers it with `EmptyTypes`.
 *
 * @category checks
 */
export const readTypesChecked = (
  options: ReadOptions | undefined,
): Result.Result<ReadOptions["types"], string> =>
  Result.flatMap(readTypes(options), (types) =>
    types === undefined || isNames(types)
      ? Result.succeed(types)
      : Result.fail("types must be a list of names"),
  );

/**
 * What a list says of a `prefix` sent past the types that is no text, or nothing when it is text.
 *
 * @category checks
 */
export const badPrefix = (prefix: string): Option.Option<string> =>
  Predicate.isString(prefix)
    ? Option.none()
    : Option.some(`prefix must be text: got ${shown(prefix)}`);

/** An object made by `{}` or with no prototype: the shape of JSON the checks read. */
const isPlain = (value: object | null | undefined): boolean =>
  Predicate.isObject(value) && [Object.prototype, null].includes(Reflect.getPrototypeOf(value));

/** The three keys an entry may have. */
const ENTRY_KEYS: ReadonlyArray<PropertyKey> = ["type", "body", "metadata"];

const refuse = (part: BadEntry["part"]) => Result.fail(new BadEntry({ part }));

/**
 * The JSON text of a value that is JSON and that `also` accepts, or nothing when the value is none, or too deep or too tangled for a store to keep.
 * `isJson` refuses a `Date`, a `Map` and a class instance, so a value that passes it is made of plain objects, arrays and primitives.
 */
const written = (
  value: Schema.Json | undefined,
  also: (value: Schema.Json) => boolean = () => true,
): Option.Option<string> => {
  const text = Result.try(() => (isJson(value) && also(value) ? JSON.stringify(value) : undefined));

  return Result.isSuccess(text) && Predicate.isString(text.success)
    ? Option.some(text.success)
    : Option.none();
};

/** The three parts of a caller's entry, as step 3 read them: none is checked yet. */
export interface Parts {
  readonly type: NewEntry["type"];
  readonly body: NewEntry["body"];
  /** The metadata sent, or `{}` when the entry has no `metadata` key. */
  readonly slots: NewEntry["metadata"];
}

/**
 * Step 3 of an append: the caller's entry read once, or none when it is no plain object whose own keys are `type`, `body` and maybe `metadata`. A getter or a
 * Proxy that throws is an entry that is wrong, and every later step uses what was read. A stamp reads the entry here too, so it reads it as the checks do.
 */
export const parts = (entry: NewEntry): Option.Option<Parts> => {
  const read = Result.try(() => ({
    plain: isPlain(entry) && !Reflect.ownKeys(entry).some((key) => !ENTRY_KEYS.includes(key)),
    type: entry.type,
    body: entry.body,
    slots: Object.hasOwn(entry, "metadata") ? entry.metadata : {},
  }));

  return Result.isSuccess(read) && read.success.plain
    ? Option.some({ type: read.success.type, body: read.success.body, slots: read.success.slots })
    : Option.none();
};

/**
 * Step 6's read of the metadata sent: the JSON text kept for it, when it is a record of JSON and that text reads back as a record; none else. No plain-object
 * check is needed: `isJson` in `written` refuses a Date, a Map and a class instance. A stamp reads the metadata here too, and stamps the record this text reads
 * back as, so it judges and reads the metadata exactly as the checks do.
 */
export const metadataText = (slots: Parts["slots"]): Option.Option<MetadataText> =>
  Option.flatMap(written(slots, isMetadata), asMetadata.option);

/** What `expectedRevision` is: left out, a revision, or a part that is wrong. */
const readExpected = (
  given: Revision | undefined,
): Result.Result<Option.Option<Revision>, BadEntry> =>
  Option.match(Option.fromUndefinedOr(given), {
    onNone: () => Result.succeed(Option.none()),
    onSome: (each) =>
      isRevision(each) ? Result.succeed(Option.some(each)) : refuse("expectedRevision"),
  });

/** The parts of a call that a check read and found right, as it read them: what a span says of an append, so a span never reads the caller's entry again. */
export interface Seen {
  readonly stream?: string;
  readonly id?: EntryId;
  readonly type?: string;
  readonly expected?: Revision;
}

/** A refusal, and what the check had read right before it. */
export interface Turned {
  readonly refusal: BadEntry | TooBig;
  readonly seen: Seen;
}

const turned = (refusal: BadEntry | TooBig, seen: Seen): Result.Result<never, Turned> =>
  Result.fail({ refusal, seen });

/** What an entry that passed every check was read as. */
export const seenIn = (checked: Checked): Seen => ({
  stream: checked.stream,
  id: checked.id,
  type: checked.type,
  ...Option.match(checked.expected, { onNone: () => ({}), onSome: (expected) => ({ expected }) }),
});

/**
 * Steps 1 to 8 of an append: the first wrong part refuses as `BadEntry` naming it, and an entry over the limit as `TooBig`. Each part of the caller's entry and
 * options is read once. The JSON checks and the write read a body or a metadata value again, so the text kept for each is read back: a value that
 * changes as it is read is refused, or kept as text that reads back. No input makes it throw.
 */
export const check = (
  stream: string,
  id: EntryId,
  entry: NewEntry,
  options: AppendOptions | undefined,
  settings: Settings,
): Result.Result<Checked, Turned> => {
  if (!isName(stream)) {
    return turned(new BadEntry({ part: "stream" }), {});
  }

  if (!isId(id)) {
    return turned(new BadEntry({ part: "id" }), { stream });
  }

  const read = parts(entry);

  if (Option.isNone(read)) {
    return turned(new BadEntry({ part: "entry" }), { stream, id });
  }

  const { type, body: sentBody, slots } = read.value;

  if (!isName(type)) {
    return turned(new BadEntry({ part: "type" }), { stream, id });
  }

  const seen = { stream, id, type };
  const body = Option.flatMap(written(sentBody), asBody.option);

  if (Option.isNone(body)) {
    return turned(new BadEntry({ part: "body" }), seen);
  }

  const metadata = metadataText(slots);

  if (Option.isNone(metadata)) {
    return turned(new BadEntry({ part: "metadata" }), seen);
  }

  const given = Result.try(() => options?.expectedRevision);
  const expected = Result.isSuccess(given)
    ? readExpected(given.success)
    : refuse("expectedRevision");

  if (Result.isFailure(expected)) {
    return turned(expected.failure, seen);
  }

  const bytes = encoder.encode(`${stream}${id}${type}${body.value}${metadata.value}`).length;

  const settled = {
    ...seen,
    ...Option.match(expected.success, {
      onNone: () => ({}),
      onSome: (each) => ({ expected: each }),
    }),
  };

  return bytes > settings.limits.bytes
    ? turned(new TooBig({ bytes, limit: settings.limits.bytes }), settled)
    : Result.succeed({
        stream,
        id,
        type,
        body: body.value,
        metadata: metadata.value,
        bytes,
        expected: expected.success,
      });
};

/** What the stream already holds under an id, as a provider looked it up: its type, its body as parsed JSON, and the place it was given. */
export interface Found {
  readonly type: string;
  readonly body: Schema.Json;
  readonly placed: Placed;
}

/** An entry that is new: it is kept at this revision. */
export class Fresh extends Data.TaggedClass("Fresh")<{ readonly revision: Revision }> {}

/** An entry sent again: nothing is kept, and the answer is the first one. */
export class Resent extends Data.TaggedClass("Resent")<{ readonly placed: Placed }> {}

/**
 * Steps 9 and 10: the stream holds this id with the same type and an equal body, as parsed JSON, and the answer is its first `Placed`, whatever the expected
 * revision; with another type or body the id is reused; a new id with an expected revision that is not the head is a conflict; else it is kept at the next
 * revision. A resend is answered before the revision is looked at, so a writer that lost its answer is never refused by its own entry.
 */
export const decide = (
  found: Found | undefined,
  head: Revision,
  checked: Checked,
): Result.Result<Fresh | Resent, IdReused | RevisionConflict> => {
  if (found !== undefined) {
    return found.type === checked.type && Equal.equals(found.body, bodyOf(checked.body))
      ? Result.succeed(new Resent({ placed: found.placed }))
      : Result.fail(new IdReused({}));
  }

  if (Option.isSome(checked.expected) && checked.expected.value !== head) {
    return Result.fail(new RevisionConflict({ expected: checked.expected.value, actual: head }));
  }

  return Result.succeed(new Fresh({ revision: Revision.make(head + 1) }));
};
