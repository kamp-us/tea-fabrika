/**
 * How a read or a write of a host fails. No read failure ever means "empty": a host with nothing to give answers, and a failure is a failure. Only `WriteMayHaveApplied` means a write may have changed something.
 *
 * **Details**
 *
 * `HostUnavailable`, `HostRefused`, `HostUnreadable` and `WriteMayHaveApplied` may hold the failure under them as a hidden cause (`Hidden.Cause`): an adapter fills it with `Redacted.make(failure)`, a caller reads it on purpose with `Redacted.value`, and JSON writes `"<redacted>"` in its place. A guard of the core, which has no failure under it, gives none. `TooMany` wraps nothing.
 *
 * `HostRefused` always says why, by its `reason`: a plain word from a closed list, safe to record, that holds no text of the host's.
 */
import * as Hidden from "@kalfa/diagnostics/Hidden";
import type { NoSuchCommit } from "@kalfa/git/Repository";
import { Schema } from "effect";

import { ChangeRequestId, QueueEntry } from "./ChangeRequest.ts";
import { Action } from "./internal/action.ts";
import { Answered } from "./internal/answered.ts";
import { Missing } from "./RefRule.ts";

// The failure under an error, if it has one: never shown, and written as `"<redacted>"` in JSON.
const fields = { cause: Schema.optional(Hidden.Cause) };

/**
 * The host could not answer now. A retry may help.
 *
 * @category errors
 */
export class HostUnavailable extends Schema.TaggedError<
  HostUnavailable,
  { readonly brand: unique symbol }
>()("HostUnavailable", fields) {}

/**
 * The host said no, and `reason` says why, in the order a call meets them:
 *
 * - `login`: the host did not take the login.
 * - `grant`: the access grant does not open this action on this repository (exact text).
 * - `expired`: the access grant's time is up.
 * - `missing`: it is not there, as far as this login can see.
 * - `kind`: a comment's target is there, as the other kind (an issue's number asked as a change request, or the other way).
 * - `moved`: the host answered about another number than the one asked.
 * - `letter_case`: the host holds the asked repository under another letter case; Code hosting's paths are exact text.
 * - `denied`: the host's own no, for a reason it gave in its answer (a permission, a lock, a rule, a body it will not take).
 *
 * A failure under it is its hidden cause.
 *
 * @category errors
 */
export class HostRefused extends Schema.TaggedError<
  HostRefused,
  { readonly brand: unique symbol }
>()("HostRefused", {
  reason: Schema.Literals([
    "login",
    "grant",
    "expired",
    "missing",
    "kind",
    "moved",
    "letter_case",
    "denied",
  ]),
  ...fields,
}) {}

/**
 * The host gave an answer this package cannot read, or one that is not about what was asked.
 *
 * @category errors
 */
export class HostUnreadable extends Schema.TaggedError<
  HostUnreadable,
  { readonly brand: unique symbol }
>()("HostUnreadable", fields) {}

/**
 * A list is longer than `codehost.list.most`. It is never cut: the failure holds the limit it passed.
 *
 * @category errors
 */
export class TooMany extends Schema.TaggedError<TooMany, { readonly brand: unique symbol }>()(
  "TooMany",
  {
    most: Schema.Int,
  },
) {}

/**
 * Every failure of a read.
 *
 * @category errors
 */
export type ReadError = HostUnavailable | HostRefused | HostUnreadable | TooMany;

/**
 * The host may have carried the write out before it failed: read back before a retry. A read never fails with it.
 *
 * @category errors
 */
export class WriteMayHaveApplied extends Schema.TaggedError<
  WriteMayHaveApplied,
  { readonly brand: unique symbol }
>()("WriteMayHaveApplied", fields) {}

/**
 * Every failure any write shares. Only `WriteMayHaveApplied` means something may have changed; the others mean nothing did.
 *
 * @category errors
 */
export type WriteError = HostUnavailable | HostRefused | WriteMayHaveApplied;

/** A live change request already has these source and target branches. */
export class AlreadyOpen extends Schema.TaggedError<
  AlreadyOpen,
  { readonly brand: unique symbol }
>()("AlreadyOpen", fields) {}

/** The source branch or target branch does not exist. */
export class NoSuchBranch extends Schema.TaggedError<
  NoSuchBranch,
  { readonly brand: unique symbol }
>()("NoSuchBranch", fields) {}

const changeFields = { id: ChangeRequestId, ...fields };

/** The host has no change request with this id. */
export class NoSuchChangeRequest extends Schema.TaggedError<
  NoSuchChangeRequest,
  { readonly brand: unique symbol }
>()("NoSuchChangeRequest", changeFields) {}

/** The host already merged the change request. */
export class ChangeRequestEnded extends Schema.TaggedError<
  ChangeRequestEnded,
  { readonly brand: unique symbol }
>()("ChangeRequestEnded", changeFields) {}

/** The host's rule, or the terms sent with the ask, do not allow this commit in the queue now. Nothing was queued. */
export class NotReady extends Schema.TaggedError<NotReady, { readonly brand: unique symbol }>()(
  "NotReady",
  { missing: Schema.NonEmptyArray(Missing), ...fields },
) {}

/** The change request already waits in the queue, for the commit its entry names. Nothing was queued. */
export class AlreadyQueued extends Schema.TaggedError<
  AlreadyQueued,
  { readonly brand: unique symbol }
>()("AlreadyQueued", { entry: QueueEntry, ...fields }) {}

/** The entry this request asked for was taken out of the queue, so the request makes none. Another one may queue the change request again. */
export class EntryWithdrawn extends Schema.TaggedError<
  EntryWithdrawn,
  { readonly brand: unique symbol }
>()("EntryWithdrawn", { entry: QueueEntry, ...fields }) {}

export type OpenError = WriteError | AlreadyOpen | NoSuchBranch;
export type CloseError = WriteError | NoSuchChangeRequest | ChangeRequestEnded;
export type PostCheckError = WriteError | NoSuchCommit;
export type QueueError =
  | WriteError
  | NotReady
  | AlreadyQueued
  | EntryWithdrawn
  | NoSuchChangeRequest
  | ChangeRequestEnded;
export type WithdrawError = WriteError | NoSuchChangeRequest;

/**
 * The host's access grant is not the one asked: it opens another repository, less than was asked, more than the host gives for the ask, or it is
 * already out of time. It holds the actions asked, what the host gives for them, the actions the host opened, and the host's whole answer but its secret, so a record of the refusal keeps what the host made: the
 * account, the repositories (`"all"` included), the actions and until when.
 *
 * @category errors
 */
export class GrantRefused extends Schema.TaggedError<
  GrantRefused,
  { readonly brand: unique symbol }
>()("GrantRefused", {
  reason: Schema.Literals(["repositories", "narrower", "wider", "expired"]),
  asked: Schema.Array(Action),
  gives: Schema.Array(Action),
  opened: Schema.Array(Action),
  answered: Answered,
}) {}

/**
 * Every failure of an access grant. A grant reads no list, so it never fails `TooMany`, and a grant made but never received opens nothing, so it
 * never fails `WriteMayHaveApplied`.
 *
 * @category errors
 */
export type GrantError = GrantRefused | HostUnavailable | HostRefused | HostUnreadable;
