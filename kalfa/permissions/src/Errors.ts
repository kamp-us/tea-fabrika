/**
 * What a check answers with when it does not give a proof: a denial, and a store that could not be read.
 *
 * **Details**
 *
 * `Denied` says who lacked which permission on which object. `PermissionsUnavailable` holds one of the Ledger's own failures as its `reason`, which
 * is also its `cause`, so a caller catches it with `Effect.catchReason("PermissionsUnavailable", "BadRow", ...)` and tells the one a retry cannot help
 * from the two it can.
 */
import { Failure } from "@kalfa/ledger";
import { Schema } from "effect";

/**
 * A check found the subject does not hold the permission on the object.
 *
 * @category errors
 */
export class Denied extends Schema.TaggedError<Denied, { readonly brand: unique symbol }>()(
  "Denied",
  {
    subject: Schema.String,
    permission: Schema.String,
    object: Schema.String,
  },
) {
  override get message(): string {
    return `${this.subject} lacks ${this.permission} on ${this.object}`;
  }
}

/**
 * The relationships could not be read: the reason is one of the Ledger's own failures, which is also the error's cause.
 *
 * @category errors
 */
export class PermissionsUnavailable extends Schema.TaggedError<
  PermissionsUnavailable,
  { readonly brand: unique symbol }
>()("PermissionsUnavailable", { reason: Failure }) {
  override readonly cause = this.reason;

  override get message(): string {
    return `permissions could not be read: ${this.reason._tag}`;
  }
}
