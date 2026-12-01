/**
 * The port Membership keeps a project's changes through: read after a revision, append at the revision you read, and wait for the log to grow.
 *
 * **Details**
 *
 * The words are the Ledger's. A log checks the revision: what is in it was accepted by `Membership`, which reads, decides and appends once with the
 * revision it read (decision 0090). A log with admissions, as on the Ledger, may also refuse a change, `ChangeRefused` with `NotAdmitted`; the memory log
 * never does. Its calls fail with Identity's own `IdentityUnavailable`; only an append that lost the race fails `RevisionConflict`, and no caller of
 * `Membership` ever meets it.
 */
import { Context, Schema, type Effect } from "effect";
import type { ChangeRefused, IdentityUnavailable } from "./Errors.ts";
import { Revision } from "./Ids.ts";
import type { Kept } from "./Kept.ts";

/**
 * An append that named the revision it read, and the log has moved: what it expected and the log's head now.
 *
 * @category refusals
 */
export class RevisionConflict extends Schema.TaggedError<RevisionConflict, { readonly brand: unique symbol }>()(
  "RevisionConflict",
  { expected: Revision, actual: Revision },
) {}

/**
 * Where a project's accepted changes are kept, in order, one per revision.
 *
 * @category services
 */
export class MembershipLog extends Context.Service<
  MembershipLog,
  {
    /** Every change kept after `after`, with the time it was kept at, oldest first: the one at after + 1 first. Past the head: none. */
    readonly read: (after: Revision) => Effect.Effect<ReadonlyArray<Kept>, IdentityUnavailable>;
    /**
     * Keeps `kept`, the change and its time, at expected + 1 while the head is still `expected`, and answers that revision. Otherwise `RevisionConflict` with
     * the head as `actual`, and nothing kept. A log with admissions may refuse it `ChangeRefused` with `NotAdmitted`, keeping nothing.
     */
    readonly append: (
      kept: Kept,
      expected: Revision,
    ) => Effect.Effect<Revision, RevisionConflict | ChangeRefused | IdentityUnavailable>;
    /** Answers a revision past `after` once the log has grown past it, at once if it already has. */
    readonly wait: (after: Revision) => Effect.Effect<Revision, IdentityUnavailable>;
  }
>()("@kalfa/identity/MembershipLog") {}
