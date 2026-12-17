/**
 * What a remote ledger does on the caller's side, around the call it sends: the Ledger's own checks before it sends, and the check of an answer after.
 *
 * **Details**
 *
 * An append is checked by steps 1 to 7 of the Ledger's own checks, with no size limit, since only the far Ledger knows its limit. A read, a wait, a follow and
 * a list run the Ledger's own guards with the same texts. A stream name no append would take reads nothing, and waits and follows until interrupted, and a prefix no name can
 * start lists nothing, each with nothing sent. The texts and the order are the stub's (`cloudflare/Stub.ts`), which keeps its own copy until it moves onto
 * this file. No transport is named here: each function takes the send it guards.
 */
import { Cause, type Duration, Effect, Exit, Option, Redacted, Result, Stream } from "effect";

import type { Entry, NewEntry, Placed, Revision } from "../Entry.ts";
import type { EntryId } from "../EntryId.ts";
import { BadRow, EmptyTypes, type Failure, type Refusal } from "../Errors.ts";
import type { AppendOptions, ReadOptions } from "../Ledger.ts";
import type { Settings } from "../Settings.ts";
import * as Checks from "./checks.ts";

/**
 * How long a far wait goes with no wake before it asks again, when its remote ledger is told nothing: as long polling's own bound (SQS's `WaitTimeSeconds` is
 * at most 20 seconds). A wake is a hint, so a lost one costs one recheck, never a hung wait.
 *
 * @category constants
 */
export const RECHECK: Duration.Input = "20 seconds";

/** The checks of an append on the caller's side: every step but the size, which is the far Ledger's. */
const NO_LIMIT: Settings = { limits: { bytes: Number.POSITIVE_INFINITY } };

/**
 * An append as it crosses, once the checks passed: the parts as the checks read them, the entry made again from the JSON text the checks wrote, so no getter,
 * prototype or `toJSON` of the caller's value crosses.
 *
 * @category models
 */
interface AppendSent {
  readonly stream: string;
  readonly id: EntryId;
  readonly entry: {
    readonly type: string;
    readonly body: NewEntry["body"];
    readonly metadata: NonNullable<NewEntry["metadata"]>;
  };
  readonly expected: Option.Option<Revision>;
}

/**
 * An append checked on the caller's side, then sent: a refusal of the checks fails at once and sends nothing.
 *
 * @category calls
 */
export const append = <E>(
  stream: string,
  id: EntryId,
  entry: NewEntry,
  options: AppendOptions | undefined,
  send: (sent: AppendSent) => Effect.Effect<Placed, Refusal | E>,
): Effect.Effect<Placed, Refusal | E> =>
  Effect.suspend(() => {
    const checked = Checks.check(stream, id, entry, options, NO_LIMIT);

    if (Result.isFailure(checked)) {
      return Effect.fail(checked.failure.refusal);
    }

    const { type, body, metadata, expected } = checked.success;

    return send({
      stream: checked.success.stream,
      id: checked.success.id,
      entry: { type, body: Checks.parsed(body), metadata: Checks.parsedMetadata(metadata) },
      expected,
    });
  });

/** A guard's text as the defect the Ledger dies with. */
const dieWith = (text: string) => Effect.die(new Error(text));

/**
 * A read guarded on the caller's side, then sent: an `after` or options past the types die with the Ledger's texts, an empty list of types fails
 * `EmptyTypes`, and a stream name no append would take reads nothing; none of these sends.
 *
 * @category calls
 */
export const read = (
  stream: string,
  after: Revision,
  options: ReadOptions | undefined,
  send: (
    stream: string,
    after: Revision,
    types: ReadonlyArray<string> | undefined,
  ) => Stream.Stream<Entry, EmptyTypes | Failure>,
): Stream.Stream<Entry, EmptyTypes | Failure> =>
  Stream.unwrap(
    Effect.suspend(() => {
      const wrongAfter = Checks.badAfter(after);

      if (Option.isSome(wrongAfter)) {
        return dieWith(wrongAfter.value);
      }

      const told = Checks.readTypesChecked(options);

      if (Result.isFailure(told)) {
        return dieWith(told.failure);
      }

      const types = told.success;

      if (types !== undefined && types.length === 0) {
        return Effect.succeed(Stream.fail(new EmptyTypes({})));
      }

      // A stream no append would take holds nothing.
      return Effect.succeed(Checks.isName(stream) ? send(stream, after, types) : Stream.empty);
    }),
  );

/**
 * A wait guarded on the caller's side, then sent: an `after` past the types dies with the Ledger's text, and a stream name no append would take waits until
 * interrupted, with nothing sent.
 *
 * @category calls
 */
export const wait = (
  stream: string,
  after: Revision,
  send: (stream: string, after: Revision) => Effect.Effect<Revision, Failure>,
): Effect.Effect<Revision, Failure> =>
  Effect.suspend(() => {
    const wrongAfter = Checks.badAfter(after);

    if (Option.isSome(wrongAfter)) {
      return dieWith(wrongAfter.value);
    }

    // A stream no append would take never grows: its wait answers only to an interrupt.
    return Checks.isName(stream) ? send(stream, after) : Effect.never;
  });

/**
 * A follow guarded on the caller's side, then sent: an `after` past the types dies with the Ledger's text, and a stream name no append would take gives
 * nothing and never ends, with nothing sent.
 *
 * @category calls
 */
export const follow = (
  stream: string,
  after: Revision,
  send: (stream: string, after: Revision) => Stream.Stream<Entry, Failure>,
): Stream.Stream<Entry, Failure> =>
  Stream.unwrap(
    Effect.suspend(() => {
      const wrongAfter = Checks.badAfter(after);

      if (Option.isSome(wrongAfter)) {
        return dieWith(wrongAfter.value);
      }

      // A stream no append would take never grows: its follow gives nothing, and ends only when its caller stops it.
      return Effect.succeed(Checks.isName(stream) ? send(stream, after) : Stream.never);
    }),
  );

/**
 * A list guarded on the caller's side, then sent: a prefix past the types dies with the Ledger's text, and a prefix with a lone surrogate lists nothing, with
 * nothing sent.
 *
 * @category calls
 */
export const streams = (
  prefix: string,
  send: (prefix: string) => Stream.Stream<string, Failure>,
): Stream.Stream<string, Failure> =>
  Stream.unwrap(
    Effect.suspend(() => {
      const wrongPrefix = Checks.badPrefix(prefix);

      if (Option.isSome(wrongPrefix)) {
        return dieWith(wrongPrefix.value);
      }

      // A prefix with a lone surrogate starts no name a stream can have.
      return Effect.succeed(Checks.isText(prefix) ? send(prefix) : Stream.empty);
    }),
  );

/**
 * A decoded answer as a call can give it: a success, or a failure of exactly one error of the call's union or one defect. A cause that decodes but is none of
 * these (empty, only an interrupt, two errors, an error and a defect) is no answer any call gives, so it is `BadRow`, holding the answer as its hidden cause.
 *
 * @category answers
 */
export const possible = <A, E>(
  exit: Exit.Exit<A, E>,
  answer: unknown,
): Effect.Effect<Exit.Exit<A, E>, BadRow> => {
  if (Exit.isSuccess(exit)) {
    return Effect.succeed(exit);
  }

  const [reason, ...more] = exit.cause.reasons;

  return reason !== undefined &&
    more.length === 0 &&
    (Cause.isFailReason(reason) || Cause.isDieReason(reason))
    ? Effect.succeed(exit)
    : Effect.fail(new BadRow({ cause: Redacted.make(answer) }));
};
