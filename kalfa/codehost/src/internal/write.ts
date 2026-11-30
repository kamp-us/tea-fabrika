/**
 * Every part of a write that product code never reaches: the adapter services, one for each kind of write, the values they hold, `Write`
 * and `writerOver`, which makes a layer's `Writer` over its own adapter values. No entry point exports this file; `Write.ts` exports `Write` and the services as types.
 *
 * **Details**
 *
 * An adapter's function sits in a `#` field of its service's value (`CommitsAdapter`, `CommentsAdapter`), and a write's effect in a `#`
 * field of the write. A `#` field is the one slot no reflection reaches, and a class with one is nominal, so no object literal is one.
 * A program that forges a service's key string gets the very value, with nothing on it to call. Only the static blocks below read the
 * fields, each into a `let` of this file that it never exports. An adapter's layer provides the kinds it fills; a program that asks a
 * kind the layer does not provide keeps it as a requirement, so it does not compile where it runs.
 */
import type { CommitId } from "@kalfa/git/CommitId";
import { Context, Effect } from "effect";
import type { Writer } from "../CodeHost.ts";
import type * as Comment from "../Comment.ts";
import type { HostUnreadable, WriteError } from "../Errors.ts";
import type * as HostCommit from "../HostCommit.ts";

/**
 * The kind of a write, as the span names it.
 *
 * @category models
 */
export type Name = "commit" | "comment";

/**
 * Plain values a span and a record keep: no path, message, text or file content.
 *
 * @category models
 */
export type Attributes = Readonly<Record<string, string | number | boolean>>;

/** An adapter's host commit: one commit on a branch, by the rule `HostCommit` gives. */
type Commit = (ask: HostCommit.HostCommit) => Effect.Effect<CommitId, HostCommit.Failure | WriteError>;

/** An adapter's comment: one comment on a change request or an issue. `HostUnreadable` means nothing was posted. */
type Post = (on: Comment.Target, text: Comment.Text) => Effect.Effect<Comment.Comment, HostUnreadable | WriteError>;

// The readers. Each class's static block sets its own when the class is defined, before any value of it exists; none is exported.
let commitOf: (held: CommitsAdapter) => Commit;
let postOf: (held: CommentsAdapter) => Post;
let carry: <A, E, R>(write: Write<A, E, R>) => Effect.Effect<A, E | WriteError, R>;

/**
 * A host's commit function, held where no reflection reaches it.
 *
 * @category models
 */
export class CommitsAdapter {
  readonly #commit: Commit;

  constructor(commit: Commit) {
    this.#commit = commit;
  }

  static {
    commitOf = (held) => held.#commit;
  }
}

/**
 * A host's comment function, held the same way.
 *
 * @category models
 */
export class CommentsAdapter {
  readonly #post: Post;

  constructor(post: Post) {
    this.#post = post;
  }

  static {
    postOf = (held) => held.#post;
  }
}

/**
 * The adapter service of a host commit.
 *
 * @category services
 */
export class Commits extends Context.Service<Commits, CommitsAdapter>()("@kalfa/codehost/Commits") {}

/**
 * The adapter service of a comment.
 *
 * @category services
 */
export class Comments extends Context.Service<Comments, CommentsAdapter>()("@kalfa/codehost/Comments") {}

/**
 * A change to the host, as a value, with its own answer, failures and adapter service. Only its own constructors make one.
 *
 * **Details**
 *
 * `name` is the kind of write and `attributes` what was asked, known before the answer. `answered(answer)` is what came back, as plain values, so a recorder that sees the answer only as a type variable still records it. `Writer.write` writes `attributes` on its span and `answered` only on success. Nothing else on a write is reachable: its effect is carried out only by `writer`.
 *
 * @category models
 */
export class Write<A, out E, out R> {
  // `#` members, so no object made by hand can match a `Write` and no reflection finds its effect.
  readonly #to: Effect.Effect<A, E | WriteError, R>;
  readonly #answered: (answer: A) => Attributes;
  readonly name: Name;
  readonly attributes: Attributes;

  private constructor(
    name: Name,
    attributes: Attributes,
    to: Effect.Effect<A, E | WriteError, R>,
    answered: (answer: A) => Attributes,
  ) {
    this.name = name;
    this.attributes = attributes;
    this.#to = to;
    this.#answered = answered;
  }

  /** What a record and the span keep of an answer: no path, message, text or content. */
  answered(answer: A): Attributes {
    return this.#answered(answer);
  }

  static {
    carry = (write) => write.#to;
  }

  /** Makes a host commit and answers its id. On success the span gets the new commit as `vcs.ref.head.revision`. */
  static commit(ask: HostCommit.HostCommit): Write<CommitId, HostCommit.Failure, Commits> {
    return new Write(
      "commit",
      {
        "kalfa.codehost.repository": ask.repository,
        "vcs.ref.head.name": ask.on.branch,
        "vcs.ref.base.revision": ask.on.parent,
        "kalfa.codehost.branch.new": ask.on._tag === "NewBranch",
        "kalfa.codehost.changes": ask.changes.size,
      },
      Commits.use((held) => commitOf(held)(ask)),
      (id) => ({ "vcs.ref.head.revision": id }),
    );
  }

  /**
   * Posts a comment on a change request or an issue and answers the comment's id and link. `HostUnreadable` means the host's answer about the target could not be read, and nothing was posted. On success the span gets `kalfa.codehost.comment.id` and `kalfa.codehost.comment.link`; the text is never on it, only its length in code points.
   */
  static comment(on: Comment.Target, text: Comment.Text): Write<Comment.Comment, HostUnreadable, Comments> {
    const kind: Attributes =
      on._tag === "OnIssue"
        ? { "kalfa.codehost.target": "issue", "kalfa.codehost.issue.id": on.id.number }
        : { "kalfa.codehost.target": "change_request", "vcs.change.id": String(on.id.number) };

    return new Write(
      "comment",
      {
        "kalfa.codehost.repository": on.id.repository,
        ...kind,
        "kalfa.codehost.comment.length": [...text].length,
      },
      Comments.use((held) => postOf(held)(on, text)),
      (comment) => ({ "kalfa.codehost.comment.id": comment.id, "kalfa.codehost.comment.link": comment.link }),
    );
  }
}

/**
 * A layer's `Writer`, over the layer's own adapter values: one span `codehost.<name>` for each write, with the write's attributes, and what `answered` gives of the answer only on success. It hands the adapter each write once and never retries, since only the caller knows if a retry is safe.
 *
 * **Details**
 *
 * The write is carried out with exactly `adapters`, never with an adapter of the caller's context: the caller's `Commits` and `Comments` are taken out and the layer's own put in. So a `Writer` taken from one layer writes only to that layer's host, wherever it runs. A kind the layer does not offer is not in `adapters`; a program that writes it still names it in its requirements, and the write dies with the service missing when it runs. No entry point exports this, so a program writes only through the `Writer` its context holds.
 *
 * The span's attributes follow OpenTelemetry's version control names where they exist (`vcs.change.id`, `vcs.ref.head.name`, `vcs.ref.base.revision`, `vcs.ref.head.revision`) and `kalfa.codehost.*` where they do not. No path, message, comment text or file content is ever an attribute.
 *
 * @category constructors
 */
export const writerOver = <Kinds extends Commits | Comments>(adapters: Context.Context<Kinds>): Writer["Service"] => ({
  write: <A, E, R>(write: Write<A, E, R>) =>
    carry(write).pipe(
      // The caller's context with its adapters swapped for this layer's. `makeUnsafe` keeps the write's own `R`: where the layer lacks a
      // kind the write names, that kind is gone from the context, and the write dies with it missing instead of using the caller's.
      Effect.updateContext((caller: Context.Context<R>) =>
        Context.makeUnsafe<R>(Context.merge(Context.omit(Commits, Comments)(caller), adapters).mapUnsafe),
      ),
      Effect.tap((answer) => Effect.annotateCurrentSpan(write.answered(answer))),
      Effect.withSpan(`codehost.${write.name}`, { attributes: write.attributes }),
    ),
});
