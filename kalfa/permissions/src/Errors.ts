/**
 * The errors a check or change may return.
 *
 * **Details**
 *
 * `Denied` says who lacked which permission on which object. `PermissionsUnavailable` holds one of the Ledger's own failures as its `reason`, which
 * is also its `cause`, so a caller catches it with `Effect.catchReason("PermissionsUnavailable", "BadRow", ...)` and tells the one a retry cannot help
 * from the two it can.
 */
import { AdmissionRefused, Failure, IdReused, TooBig } from "@kalfa/ledger";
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

/** A first holder cannot be set on this occupied relation. @category errors */
export class NotFirst extends Schema.TaggedError<NotFirst, { readonly brand: unique symbol }>()(
  "NotFirst",
  { object: Schema.String, relation: Schema.String },
) {}

/** The store refused the change for a reason outside the permission check. @category errors */
export class PermissionsRefused extends Schema.TaggedError<
  PermissionsRefused,
  { readonly brand: unique symbol }
>()("PermissionsRefused", { reason: Schema.Union([AdmissionRefused, TooBig, IdReused]) }) {
  override readonly cause = this.reason;
}
