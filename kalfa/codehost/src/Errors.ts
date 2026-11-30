/**
 * How a read or a write of a host fails. No read failure ever means "empty": a host with nothing to give answers, and a failure is a failure. Only `WriteMayHaveApplied` means a write may have changed something.
 */
import { Schema } from "effect";

/**
 * The host could not answer now. A retry may help.
 *
 * @category errors
 */
export class HostUnavailable extends Schema.TaggedError<HostUnavailable, { readonly brand: unique symbol }>()(
  "HostUnavailable",
  {},
) {}

/**
 * The host said no: the access is missing, or the read or the write is not allowed.
 *
 * @category errors
 */
export class HostRefused extends Schema.TaggedError<HostRefused, { readonly brand: unique symbol }>()(
  "HostRefused",
  {},
) {}

/**
 * The host gave an answer this package cannot read, or one that is not about what was asked.
 *
 * @category errors
 */
export class HostUnreadable extends Schema.TaggedError<HostUnreadable, { readonly brand: unique symbol }>()(
  "HostUnreadable",
  {},
) {}

/**
 * A list is longer than `codehost.list.most`. It is never cut: the failure holds the limit it passed.
 *
 * @category errors
 */
export class TooMany extends Schema.TaggedError<TooMany, { readonly brand: unique symbol }>()("TooMany", {
  most: Schema.Int,
}) {}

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
export class WriteMayHaveApplied extends Schema.TaggedError<WriteMayHaveApplied, { readonly brand: unique symbol }>()(
  "WriteMayHaveApplied",
  {},
) {}

/**
 * Every failure any write shares. Only `WriteMayHaveApplied` means something may have changed; the others mean nothing did.
 *
 * @category errors
 */
export type WriteError = HostUnavailable | HostRefused | WriteMayHaveApplied;
