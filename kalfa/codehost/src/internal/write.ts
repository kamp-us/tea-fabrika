/**
 * Every part of a write that product code never reaches: the kinds of write, `Write`, and `writerOf`, which makes a layer's writer of one
 * kind over that layer's own adapter function. No entry point exports this file; `Write.ts` exports `Write` and the types.
 *
 * **Details**
 *
 * A kind of write is one entry of `Kinds`: what it asks, what it answers and how it fails. A write holds its ask as data in a `#` field,
 * never a function, so no reflection reaches it and no object literal is one; only the static block below reads it, into a `let` of this
 * file that it never exports. A layer gives one writer service for each kind it offers (`CodeHost.CommitWriter`, `CodeHost.CommentWriter`),
 * made by `writerOf` over its own adapter function, which no one else holds. A host that lacks a kind gives no writer for it, so a program
 * that writes that kind keeps the writer as a requirement and does not compile where it runs.
 */
import type { CommitId } from "@kalfa/git/CommitId";
import { Effect } from "effect";
import type * as Comment from "../Comment.ts";
import type { HostUnreadable, WriteError } from "../Errors.ts";
import type * as HostCommit from "../HostCommit.ts";

/**
 * What a comment asks: its target and its text.
 *
 * @category models
 */
export interface CommentAsk {
  readonly on: Comment.Target;
  readonly text: Comment.Text;
}

/** Each kind of write: what it asks, what it answers, and how it fails beside every write's `WriteError`. */
interface Kinds {
  readonly commit: {
    readonly ask: HostCommit.HostCommit;
    readonly answer: CommitId;
    readonly failure: HostCommit.Failure;
  };
  readonly comment: {
    readonly ask: CommentAsk;
    readonly answer: Comment.Comment;
    readonly failure: HostUnreadable;
  };
}

/**
 * The kind of a write, as the span names it.
 *
 * @category models
 */
export type Name = keyof Kinds;

/**
 * What a write of kind `K` asks.
 *
 * @category models
 */
export type Ask<K extends Name> = Kinds[K]["ask"];

/**
 * What a write of kind `K` answers.
 *
 * @category models
 */
export type Answer<K extends Name> = Kinds[K]["answer"];

/**
 * How a write of kind `K` fails, beside every write's `WriteError`.
 *
 * @category models
 */
export type Failure<K extends Name> = Kinds[K]["failure"];

/**
 * Plain values a span and a record keep: no path, message, text or file content.
 *
 * @category models
 */
export type Attributes = Readonly<Record<string, string | number | boolean>>;

/**
 * A host's function for one kind of write: it carries an ask out, once.
 *
 * @category models
 */
export type Adapter<K extends Name> = (ask: Ask<K>) => Effect.Effect<Answer<K>, Failure<K> | WriteError>;

/**
 * The writer of one kind: it carries out a write of that kind, and of no other.
 *
 * @category models
 */
export interface Writer<K extends Name> {
  readonly write: (write: Write<K>) => Effect.Effect<Answer<K>, Failure<K> | WriteError>;
}

// The reader of a write's ask. The static block of `Write` sets it when the class is defined, before any write exists; it is not exported.
let askOf: <K extends Name>(write: Write<K>) => Ask<K>;

/**
 * A change to the host, as a value, of one kind. Only its own constructors make one.
 *
 * **Details**
 *
 * `name` is the kind of write and `attributes` what was asked, known before the answer. `answered(answer)` is what came back, as plain values, so a recorder that sees the answer only by its kind still records it. A writer writes `attributes` on its span and `answered` only on success. Nothing else on a write is reachable: its ask is carried out only by a writer of its kind.
 *
 * @category models
 */
export class Write<K extends Name> {
  // `#` members, so no object made by hand can match a `Write` and no reflection finds its ask.
  readonly #ask: Ask<K>;
  readonly #answered: (answer: Answer<K>) => Attributes;
  readonly name: K;
  readonly attributes: Attributes;

  private constructor(name: K, attributes: Attributes, ask: Ask<K>, answered: (answer: Answer<K>) => Attributes) {
    this.name = name;
    this.attributes = attributes;
    this.#ask = ask;
    this.#answered = answered;
  }

  /** What a record and the span keep of an answer: no path, message, text or content. */
  answered(answer: Answer<K>): Attributes {
    return this.#answered(answer);
  }

  static {
    askOf = (write) => write.#ask;
  }

  /** Makes a host commit and answers its id. On success the span gets the new commit as `vcs.ref.head.revision`. */
  static commit(ask: HostCommit.HostCommit): Write<"commit"> {
    return new Write(
      "commit",
      {
        "kalfa.codehost.repository": ask.repository,
        "vcs.ref.head.name": ask.on.branch,
        "vcs.ref.base.revision": ask.on.parent,
        "kalfa.codehost.branch.new": ask.on._tag === "NewBranch",
        "kalfa.codehost.changes": ask.changes.size,
      },
      ask,
      (id) => ({ "vcs.ref.head.revision": id }),
    );
  }

  /**
   * Posts a comment on a change request or an issue and answers the comment's id and link. `HostUnreadable` means the host's answer about the target could not be read, and nothing was posted. On success the span gets `kalfa.codehost.comment.id` and `kalfa.codehost.comment.link`; the text is never on it, only its length in code points.
   */
  static comment(on: Comment.Target, text: Comment.Text): Write<"comment"> {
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
      { on, text },
      (comment) => ({ "kalfa.codehost.comment.id": comment.id, "kalfa.codehost.comment.link": comment.link }),
    );
  }
}

/**
 * A layer's writer of one kind, over the layer's own adapter function: one span `codehost.<name>` for each write, with the write's attributes, and what `answered` gives of the answer only on success. It hands the adapter each write once and never retries, since only the caller knows if a retry is safe.
 *
 * **Details**
 *
 * The adapter is held only here, so a writer taken from one layer writes only to that layer's host, wherever it runs. No entry point exports this, so a program writes only through the writers its context holds.
 *
 * The span's attributes follow OpenTelemetry's version control names where they exist (`vcs.change.id`, `vcs.ref.head.name`, `vcs.ref.base.revision`, `vcs.ref.head.revision`) and `kalfa.codehost.*` where they do not. No path, message, comment text or file content is ever an attribute.
 *
 * @category constructors
 */
export const writerOf = <K extends Name>(adapter: Adapter<K>): Writer<K> => ({
  write: (write) =>
    Effect.suspend(() => adapter(askOf(write))).pipe(
      Effect.tap((answer) => Effect.annotateCurrentSpan(write.answered(answer))),
      Effect.withSpan(`codehost.${write.name}`, { attributes: write.attributes }),
    ),
});
