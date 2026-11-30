/**
 * What a project answers with when it does not take a change, and what Membership answers with when its log could not answer.
 *
 * **Details**
 *
 * A refusal goes to whoever sent the change, so it says nothing the sender did not already know: no body, no signature, no key text.
 * `IdentityUnavailable` holds one of the Ledger's own three failures as its `reason`, which is also its `cause`, so a caller catches it with
 * `Effect.catchReason("IdentityUnavailable", "BadRow", ...)` and tells the one a retry cannot help from the two it can. This file is the one place the core
 * imports the Ledger, and it takes only those three classes (decision 0091).
 */
import { BadRow, StorageFailed, Unreachable } from "@kalfa/ledger";
import { Redacted, Schema } from "effect";

/**
 * The twelve reasons a change is refused.
 *
 * @category models
 */
export const Reason = Schema.Literals([
  "NotAChange",
  "NotCreated",
  "AlreadyCreated",
  "OtherProject",
  "UnknownKey",
  "KeyOut",
  "BadSignature",
  "NotHuman",
  "KeyKnown",
  "NotIn",
  "SelfRevoke",
  "SheetNotRevoked",
]);

export type Reason = typeof Reason.Type;

/**
 * A change the project does not take, and why.
 *
 * @category refusals
 */
export class ChangeRefused extends Schema.TaggedError<ChangeRefused, { readonly brand: unique symbol }>()(
  "ChangeRefused",
  { reason: Reason },
) {}

/**
 * The membership log could not answer: the reason is one of the Ledger's own failures, which is also the error's cause.
 *
 * @category failures
 */
export class IdentityUnavailable extends Schema.TaggedError<IdentityUnavailable, { readonly brand: unique symbol }>()(
  "IdentityUnavailable",
  { reason: Schema.Union([Unreachable, StorageFailed, BadRow]) },
) {
  override readonly cause = this.reason;

  override get message(): string {
    return `identity could not be read: ${this.reason._tag}`;
  }

  /** A kept change that cannot be read back as part of the project: a retry never helps. Its cause is hidden. */
  static badRow(cause: unknown): IdentityUnavailable {
    return new IdentityUnavailable({ reason: new BadRow({ cause: Redacted.make(cause) }) });
  }
}
