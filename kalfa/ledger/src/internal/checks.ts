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
import { Data, Equal, Option, Predicate, Result, Schema } from "effect";
import { Metadata, type Placed, Revision } from "../Entry.ts";
import type { NewEntry } from "../Entry.ts";
import { EntryId } from "../EntryId.ts";
import { BadEntry, IdReused, RevisionConflict, TooBig } from "../Errors.ts";
import type { AppendOptions } from "../Ledger.ts";
import type { Settings } from "../Settings.ts";

/** The seven parts of a call, in the order `check` reads them. */
export const PARTS = ["stream", "id", "entry", "type", "body", "metadata", "expectedRevision"] as const;

/** An entry that passed every check: what a provider keeps, its body and metadata as JSON text. */
export interface Checked {
  readonly stream: string;
  readonly id: EntryId;
  readonly type: string;
  readonly body: string;
  readonly metadata: string;
  readonly bytes: number;
  readonly expected: Option.Option<Revision>;
}

const encoder = new TextEncoder();

const isId = Schema.is(EntryId);

const isJson = Schema.is(Schema.Json);

const isMetadata = Schema.is(Metadata);

const isRevision = Schema.is(Revision);

/**
 * A body or a slot read back from the JSON text a provider keeps. An own `__proto__` key stays an own key, as it was sent.
 *
 * @category decoding
 */
export const parsed = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

/**
 * Metadata read back from the JSON text a provider keeps.
 *
 * @category decoding
 */
export const parsedMetadata = Schema.decodeUnknownSync(Schema.fromJsonString(Metadata));

/** A lone surrogate: with the `u` flag a pair is one character, so only a half with no partner matches. */
const LONE_SURROGATE = /\p{Surrogate}/u;

/**
 * Text a store can keep: not empty, and with no lone surrogate. A stream name and an entry type are this.
 *
 * @category checks
 */
export const isName = (value: string): boolean =>
  Predicate.isString(value) && value !== "" && !LONE_SURROGATE.test(value);

/** An object made by `{}` or with no prototype: the shape of JSON the checks read. */
const isPlain = (value: object | null | undefined): boolean =>
  Predicate.isObject(value) && [Object.prototype, null].includes(Reflect.getPrototypeOf(value));

/** The three keys an entry may have. */
const ENTRY_KEYS: ReadonlyArray<PropertyKey> = ["type", "body", "metadata"];

const refuse = (part: BadEntry["part"]) => Result.fail(new BadEntry({ part }));

/** The JSON text of a value that is JSON, or nothing when the value is none, or too deep or too tangled for a store to keep. */
const written = (value: Schema.Json): Option.Option<string> => {
  const text = Result.try(() => (isJson(value) ? JSON.stringify(value) : undefined));

  return Result.isSuccess(text) && Predicate.isString(text.success) ? Option.some(text.success) : Option.none();
};

/** What `expectedRevision` is: left out, a revision, or a part that is wrong. Options that are no object leave it out, as `{}` does. */
const readExpected = (options: AppendOptions | undefined): Result.Result<Option.Option<Revision>, BadEntry> =>
  Option.match(Option.fromUndefinedOr(options?.expectedRevision), {
    onNone: () => Result.succeed(Option.none()),
    onSome: (given) => (isRevision(given) ? Result.succeed(Option.some(given)) : refuse("expectedRevision")),
  });

/**
 * Steps 1 to 8 of an append: the first wrong part refuses as `BadEntry` naming it, and an entry over the limit as `TooBig`. Nothing is read twice, and no
 * input makes it throw.
 */
export const check = (
  stream: string,
  id: EntryId,
  entry: NewEntry,
  options: AppendOptions | undefined,
  settings: Settings,
): Result.Result<Checked, BadEntry | TooBig> => {
  if (!isName(stream)) {
    return refuse("stream");
  }

  if (!isId(id)) {
    return refuse("id");
  }

  if (!isPlain(entry) || Reflect.ownKeys(entry).some((key) => !ENTRY_KEYS.includes(key))) {
    return refuse("entry");
  }

  const { type } = entry;

  if (!isName(type)) {
    return refuse("type");
  }

  const body = written(entry.body);

  if (Option.isNone(body)) {
    return refuse("body");
  }

  const slots = Object.hasOwn(entry, "metadata") ? entry.metadata : {};
  const metadata = isPlain(slots) && isMetadata(slots) ? written(slots) : Option.none();

  if (Option.isNone(metadata)) {
    return refuse("metadata");
  }

  const expected = readExpected(options);

  if (Result.isFailure(expected)) {
    return Result.fail(expected.failure);
  }

  const bytes = encoder.encode(`${stream}${id}${type}${body.value}${metadata.value}`).length;

  return bytes > settings.limits.bytes
    ? Result.fail(new TooBig({ bytes, limit: settings.limits.bytes }))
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

/** How many of the seven parts had passed when a check refused: the parts before the one named, and all of them for a refusal for size. */
export const passed = (refusal: BadEntry | TooBig): number =>
  Predicate.isTagged(refusal, "BadEntry") ? PARTS.indexOf(refusal.part) : PARTS.length;

/** What the stream already holds under an id, as a provider looked it up: its type and body as kept, and the place it was given. */
export interface Found {
  readonly type: string;
  readonly body: string;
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
    return found.type === checked.type && Equal.equals(parsed(found.body), parsed(checked.body))
      ? Result.succeed(new Resent({ placed: found.placed }))
      : Result.fail(new IdReused({}));
  }

  if (Option.isSome(checked.expected) && checked.expected.value !== head) {
    return Result.fail(new RevisionConflict({ expected: checked.expected.value, actual: head }));
  }

  return Result.succeed(new Fresh({ revision: Revision.make(head + 1) }));
};
