/**
 * The parts of a write that product code never reaches: `run`, the key `Writer` carries a write out by, and the adapter services, one for each
 * kind of write. No entry point exports this file, and `Write.ts` exports the services as types only, so a program can name them in its
 * requirements and never call one: every write goes through `Writer.write`.
 *
 * **Details**
 *
 * An adapter's layer provides the kinds it fills. A program that asks a kind the layer does not provide keeps it as a requirement, so it does
 * not compile where it runs.
 */
import type { CommitId } from "@kalfa/git/CommitId";
import { Context, type Effect } from "effect";
import type * as Comment from "../Comment.ts";
import type { HostUnreadable, WriteError } from "../Errors.ts";
import type * as HostCommit from "../HostCommit.ts";

/**
 * The key of the method that carries a write out. A `Symbol` and not a `Symbol.for`, so no code outside this package can make it.
 *
 * @category symbols
 */
export const run: unique symbol = Symbol("@kalfa/codehost/Write/run");

/**
 * An adapter's host commit: one commit on a branch, by the rule `HostCommit` gives.
 *
 * @category services
 */
export class Commits extends Context.Service<
  Commits,
  { readonly commit: (ask: HostCommit.HostCommit) => Effect.Effect<CommitId, HostCommit.Failure | WriteError> }
>()("@kalfa/codehost/Commits") {}

/**
 * An adapter's comment: one comment on a change request or an issue. `HostUnreadable` means nothing was posted.
 *
 * @category services
 */
export class Comments extends Context.Service<
  Comments,
  {
    readonly comment: (
      on: Comment.Target,
      text: Comment.Text,
    ) => Effect.Effect<Comment.Comment, HostUnreadable | WriteError>;
  }
>()("@kalfa/codehost/Comments") {}
