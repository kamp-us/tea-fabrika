/**
 * A change to the host as a value, whose answer, failures and adapter service have their own types.
 *
 * **Details**
 *
 * Each kind of write names the adapter service it needs in its requirements (`Commits` for a host commit, `Comments` for a comment), and an adapter's layer provides the kinds it fills, so a program that writes a kind its host does not offer does not compile. The services are exported here as types only: a program names them, and only `Writer.write` carries a write out. A write's `name` and `attributes` are known before the answer and `answered` says what a record keeps of the answer; none holds a path, a message, a text or file content, so an app can record each write from them.
 */
import type { CommitId } from "@kalfa/git/CommitId";
import { Effect } from "effect";
import type * as Comment from "./Comment.ts";
import type { HostUnreadable, WriteError } from "./Errors.ts";
import type * as HostCommit from "./HostCommit.ts";
import { Comments, Commits, run } from "./internal/write.ts";

export type { Comments, Commits } from "./internal/write.ts";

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

/**
 * A change to the host, as a value, with its own answer, failures and adapter service. Only its own constructors make one.
 *
 * **Details**
 *
 * `name` is the kind of write and `attributes` what was asked, known before the answer. `answered(answer)` is what came back, as plain values, so a recorder that sees the answer only as a type variable still records it. `Writer.write` writes `attributes` on its span and `answered` only on success.
 *
 * @category models
 */
export class Write<A, out E, out R> {
  // `#` members, so no object made by hand can match a `Write`: only the constructors below make one.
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

  /** Carries the write out with the adapter's service. Only `Writer` holds `run`. */
  [run](): Effect.Effect<A, E | WriteError, R> {
    return this.#to;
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
      Commits.use((commits) => commits.commit(ask)),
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
      Comments.use((comments) => comments.comment(on, text)),
      (comment) => ({ "kalfa.codehost.comment.id": comment.id, "kalfa.codehost.comment.link": comment.link }),
    );
  }
}
