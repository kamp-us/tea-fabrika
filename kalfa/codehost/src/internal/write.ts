/**
 * Every part of a write that product code never reaches: the kinds of write, `Write`, and `writerOf`, which makes a layer's writer of one
 * kind over that layer's own adapter function. No entry point exports this file; `Write.ts` exports `Write` and the types.
 *
 * **Details**
 *
 * A kind of write is one entry of `Kinds` and one class. A write's constructor takes only its ask, keeps a
 * copy read once through the kind's Schema in a `#` field, and derives its name, attributes and `answered` from that copy. A write is frozen
 * when it is made, its `attributes` too, and its class and prototype when the class is defined, so a record of a write always says what its
 * writer asks the host, whatever a program does to it after. No reflection reaches the ask, and only each class's static block reads it, into a `let`
 * of this file that it never exports. A layer gives one writer service for each kind it offers (`CodeHost.CommitWriter`,
 * `CodeHost.CommentWriter`), made by `writerOf` over its own adapter function, which no one else holds. A writer reads the ask through its
 * kind's `#` field, so a write of another class fails JavaScript's own brand check and the host is asked nothing. A host that lacks a kind
 * gives no writer for it, so a program that writes that kind keeps the writer as a requirement and does not compile where it runs. `Write`
 * and each writer `writerOf` makes are frozen too, so no program can re-point a constructor or a writer for the code after it.
 */
import { CommitId } from "@kalfa/git/CommitId";
import { BranchName } from "@kalfa/git/Ref";
import type { NoSuchCommit, RefMoved } from "@kalfa/git/Repository";
import { Effect, Schema } from "effect";

import * as ChangeRequest from "../ChangeRequest.ts";
import * as Check from "../Check.ts";
import * as Comment from "../Comment.ts";
import type {
  AlreadyOpen,
  AlreadyQueued,
  ChangeRequestEnded,
  EntryWithdrawn,
  HostUnreadable,
  NoSuchBranch,
  NoSuchChangeRequest,
  NotReady,
  WriteError,
} from "../Errors.ts";
import * as HostCommit from "../HostCommit.ts";
import { Terms } from "../RefRule.ts";
import { RepositoryPath } from "../RepositoryPath.ts";

/**
 * What a comment asks: its target and its text.
 *
 * @category models
 */
export interface CommentAsk {
  readonly on: Comment.Target;
  readonly text: Comment.Text;
}

/**
 * What a queue write asks: this change request, at this commit, under these terms. `request` names the ask: a host answers a repeated one
 * with the entry it first made. A refused ask made none and is not saved, so the same `request` sent again is judged anew.
 *
 * @category models
 */
export interface QueueAsk {
  readonly request: string;
  readonly change: ChangeRequest.ChangeRequestId;
  readonly expected: CommitId;
  readonly terms: Terms;
}

/**
 * What a withdrawal asks: take `entry`, the request that queued this change request at this commit, out of the queue. The host may not know
 * that request yet: it then keeps it as taken out, so it makes no entry when it does arrive. `request` names this ask.
 *
 * @category models
 */
export interface WithdrawAsk {
  readonly request: string;
  readonly change: ChangeRequest.ChangeRequestId;
  readonly commit: CommitId;
  readonly entry: string;
}

/** Each kind of write: what it asks, what it answers, and how it fails beside every write's `WriteError`. */
interface Kinds {
  readonly deleteBranch: {
    readonly ask: {
      readonly repository: RepositoryPath;
      readonly branch: BranchName;
      readonly expected: CommitId;
    };
    readonly answer: void;
    readonly failure: RefMoved | HostUnreadable;
  };
  readonly commit: {
    readonly ask: HostCommit.HostCommit;
    readonly answer: CommitId;
    readonly failure: HostCommit.Failure | HostUnreadable;
  };
  readonly comment: {
    readonly ask: CommentAsk;
    readonly answer: Comment.Posted;
    readonly failure: HostUnreadable;
  };
  readonly open: {
    readonly ask: { readonly repository: RepositoryPath; readonly ask: ChangeRequest.OpenAsk };
    readonly answer: ChangeRequest.Draft | ChangeRequest.Open;
    readonly failure: AlreadyOpen | NoSuchBranch;
  };
  readonly close: {
    readonly ask: { readonly id: ChangeRequest.ChangeRequestId };
    readonly answer: ChangeRequest.Closed;
    readonly failure: NoSuchChangeRequest | ChangeRequestEnded;
  };
  readonly closeNote: {
    readonly ask: { readonly id: ChangeRequest.ChangeRequestId; readonly note: Comment.Text };
    readonly answer: Comment.Posted;
    readonly failure: NoSuchChangeRequest | HostUnreadable;
  };
  readonly postCheck: {
    readonly ask: {
      readonly repository: RepositoryPath;
      readonly commit: CommitId;
      readonly post: Check.CheckPost;
    };
    readonly answer: Check.Check;
    readonly failure: NoSuchCommit;
  };
  readonly queue: {
    readonly ask: QueueAsk;
    readonly answer: ChangeRequest.QueueEntry;
    readonly failure:
      | NotReady
      | AlreadyQueued
      | EntryWithdrawn
      | NoSuchChangeRequest
      | ChangeRequestEnded;
  };
  readonly withdraw: {
    readonly ask: WithdrawAsk;
    readonly answer: ChangeRequest.Withdrawal;
    readonly failure: NoSuchChangeRequest;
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
export type Adapter<K extends Name> = (
  ask: Ask<K>,
) => Effect.Effect<Answer<K>, Failure<K> | WriteError>;

/**
 * The writer of one kind: it carries out a write of that kind, and of no other.
 *
 * @category models
 */
export interface Writer<K extends Name> {
  readonly write: (write: Write<K>) => Effect.Effect<Answer<K>, Failure<K> | WriteError>;
}

/**
 * A copy of `ask` this package owns: every field read once, through the kind's own Schema, each byte array copied into its own buffer, and
 * the commit and its branch frozen. An ask the Schema refuses throws. No freeze holds a `Map` or a non-empty `Uint8Array`, so a writer
 * calls this again for each adapter call: whatever an adapter changes is its own copy. When JavaScript ships an immutable `ArrayBuffer`
 * (TC39's `transferToImmutable`), it is the read-only view that can take the place of the per-call copy.
 */
const ownedCommit = (ask: HostCommit.HostCommit): HostCommit.HostCommit => {
  const encoded = Schema.encodeUnknownSync(HostCommit.HostCommit)(ask);
  const owned = Schema.decodeUnknownSync(HostCommit.HostCommit)({
    ...encoded,
    // `new Uint8Array(bytes)`, never `bytes.slice()`: a Node `Buffer`'s slice shares its memory.
    changes: new Map(
      [...encoded.changes].map(([path, change]) => [
        path,
        change === "absent" ? change : new Uint8Array(change),
      ]),
    ),
  });

  Object.freeze(owned.on);
  return Object.freeze(owned);
};

/** The same for a comment's target and text. */
const ownedComment = (ask: CommentAsk): CommentAsk => ({
  on: Schema.decodeUnknownSync(Comment.Target)(Schema.encodeUnknownSync(Comment.Target)(ask.on)),
  text: Schema.decodeUnknownSync(Comment.Text)(ask.text),
});

/** Freezes a decoded value and every list and object it holds. */
const frozen = <A extends object>(value: A): A => {
  for (const each of Object.values(value)) {
    if (typeof each === "object" && each !== null) {
      frozen(each);
    }
  }

  return Object.freeze(value);
};

/** The same for a queue ask, frozen whole: its rule's lists are the terms a host judges by. */
const ownedQueue = (ask: QueueAsk): QueueAsk =>
  frozen({
    request: Schema.decodeUnknownSync(ChangeRequest.QueueEntry.fields.request)(ask.request),
    change: Schema.decodeUnknownSync(ChangeRequest.ChangeRequestId)(
      Schema.encodeUnknownSync(ChangeRequest.ChangeRequestId)(ask.change),
    ),
    expected: Schema.decodeUnknownSync(CommitId)(ask.expected),
    terms: Schema.decodeUnknownSync(Terms)(ask.terms),
  });

/** The same for a withdrawal. */
const ownedWithdraw = (ask: WithdrawAsk): WithdrawAsk => {
  const nameOf = Schema.decodeUnknownSync(ChangeRequest.QueueEntry.fields.request);

  return frozen({
    request: nameOf(ask.request),
    change: Schema.decodeUnknownSync(ChangeRequest.ChangeRequestId)(
      Schema.encodeUnknownSync(ChangeRequest.ChangeRequestId)(ask.change),
    ),
    commit: Schema.decodeUnknownSync(CommitId)(ask.commit),
    entry: nameOf(ask.entry),
  });
};

// The readers of a write's ask. Each class's static block sets its own when the class is defined, before any write exists; none is exported.
let deletionAskOf: (write: DeleteBranchWrite) => Ask<"deleteBranch">;
let commitAskOf: (write: CommitWrite) => HostCommit.HostCommit;
let commentAskOf: (write: CommentWrite) => CommentAsk;
let openAskOf: (write: OpenWrite) => Ask<"open">;
let closeAskOf: (write: CloseWrite) => Ask<"close">;
let closeNoteAskOf: (write: CloseNoteWrite) => Ask<"closeNote">;
let postCheckAskOf: (write: PostCheckWrite) => Ask<"postCheck">;
let queueAskOf: (write: QueueWrite) => QueueAsk;
let withdrawAskOf: (write: WithdrawWrite) => WithdrawAsk;

/** Delete one exact branch after checking its expected commit. */
export class DeleteBranchWrite {
  readonly #ask: Ask<"deleteBranch">;
  readonly name = "deleteBranch" as const;
  readonly attributes: Attributes;
  readonly answered = (): Attributes => ({});

  constructor(repository: RepositoryPath, branch: BranchName, expected: CommitId) {
    this.#ask = Object.freeze({
      repository: Schema.decodeUnknownSync(RepositoryPath)(repository),
      branch: Schema.decodeUnknownSync(BranchName)(branch),
      expected: Schema.decodeUnknownSync(CommitId)(expected),
    });
    this.attributes = Object.freeze({
      "kalfa.codehost.repository": this.#ask.repository,
      "vcs.ref.head.name": this.#ask.branch,
      "vcs.ref.head.revision": this.#ask.expected,
    });
    Object.freeze(this);
  }

  static {
    deletionAskOf = (write) => write.#ask;
    Object.freeze(this.prototype);
    Object.freeze(this);
  }
}

/**
 * A host commit, as a value. Its name, attributes and `answered` all come from the one ask it holds, and it is frozen when made, so a record
 * of it says what the host is asked, whoever made it and whatever happens to it after.
 *
 * **Details**
 *
 * The constructor takes only the ask, and keeps a copy of it read once through `HostCommit`'s Schema: an ask that is not one throws, and
 * one changed after the write was made changes nothing. Each byte array is copied, and each adapter call is handed a fresh copy, so
 * neither the caller nor an adapter can change what a later call asks. `answered` is the write's own field, not its prototype's, so no prototype a
 * program gives it can stand in for it. `HostUnreadable` means an answer of the host before the branch moved could not be read, or was
 * about something else, and nothing changed. On success the span gets the new commit as `vcs.ref.head.revision`.
 *
 * @category models
 */
export class CommitWrite {
  // A `#` member, so no object made by hand is a `CommitWrite`, no reflection finds the ask, and a write of another kind fails its read.
  readonly #ask: HostCommit.HostCommit;
  readonly name = "commit" as const;
  readonly attributes: Attributes;
  /** What a record and the span keep of an answer: the new commit's id. */
  readonly answered = (id: CommitId): Attributes => ({ "vcs.ref.head.revision": id });

  constructor(ask: HostCommit.HostCommit) {
    const owned = ownedCommit(ask);

    this.#ask = owned;
    this.attributes = Object.freeze({
      "kalfa.codehost.repository": owned.repository,
      "vcs.ref.head.name": owned.on.branch,
      "vcs.ref.base.revision": owned.on.parent,
      "kalfa.codehost.branch.new": owned.on._tag === "NewBranch",
      "kalfa.codehost.changes": owned.changes.size,
    });
    Object.freeze(this);
  }

  static {
    commitAskOf = (write) => write.#ask;
    Object.freeze(this.prototype);
    Object.freeze(this);
  }
}

/**
 * A comment, as a value, held the same way: its name and attributes come from its own target and text, and it is frozen when made.
 *
 * **Details**
 *
 * `HostUnreadable` means the host's answer about the target could not be read, and nothing was posted. On success the span gets `kalfa.codehost.comment.id` and `kalfa.codehost.comment.link`; the text is never on it, only its length in code points.
 *
 * @category models
 */
export class CommentWrite {
  // A `#` member, as on `CommitWrite`.
  readonly #ask: CommentAsk;
  readonly name = "comment" as const;
  readonly attributes: Attributes;
  /** What a record and the span keep of an answer: the comment's id and link. */
  readonly answered = (comment: Comment.Posted): Attributes => ({
    "kalfa.codehost.comment.id": comment.id,
    "kalfa.codehost.comment.link": comment.link,
  });

  constructor(ask: CommentAsk) {
    const owned = ownedComment(ask);
    const kind: Attributes =
      owned.on._tag === "OnIssue"
        ? { "kalfa.codehost.target": "issue", "kalfa.codehost.issue.id": owned.on.id.number }
        : {
            "kalfa.codehost.target": "change_request",
            "vcs.change.id": String(owned.on.id.number),
          };

    Object.freeze(owned.on.id);
    Object.freeze(owned.on);
    this.#ask = Object.freeze(owned);
    this.attributes = Object.freeze({
      "kalfa.codehost.repository": owned.on.id.repository,
      ...kind,
      "kalfa.codehost.comment.length": [...owned.text].length,
    });
    Object.freeze(this);
  }

  static {
    commentAskOf = (write) => write.#ask;
    Object.freeze(this.prototype);
    Object.freeze(this);
  }
}

const changeAnswer = (change: Answer<"open"> | Answer<"close">): Attributes => ({
  "vcs.change.id": String(change.id.number),
  "vcs.change.state": change._tag === "Draft" ? "wip" : change._tag === "Open" ? "open" : "closed",
});

/** A frozen write that opens a change request. */
export class OpenWrite {
  readonly #ask: Ask<"open">;
  readonly name = "open" as const;
  readonly attributes: Attributes;
  readonly answered = (change: Answer<"open">): Attributes => changeAnswer(change);

  constructor(repository: RepositoryPath, ask: ChangeRequest.OpenAsk) {
    const targetRepository = Schema.decodeUnknownSync(RepositoryPath)(repository);
    const owned = Schema.decodeUnknownSync(ChangeRequest.OpenAsk)(
      Schema.encodeUnknownSync(ChangeRequest.OpenAsk)(ask),
    );
    Object.freeze(owned.source);
    this.#ask = Object.freeze({ repository: targetRepository, ask: Object.freeze(owned) });
    this.attributes = Object.freeze({
      "kalfa.codehost.repository": targetRepository,
      "vcs.ref.head.name": owned.source.name,
      "vcs.ref.base.name": owned.target,
    });
    Object.freeze(this);
  }

  static {
    openAskOf = (write) => write.#ask;
    Object.freeze(this.prototype);
    Object.freeze(this);
  }
}

/** A frozen write that closes a change request and does nothing else: a note is its own `closeNote` write. */
export class CloseWrite {
  readonly #ask: Ask<"close">;
  readonly name = "close" as const;
  readonly attributes: Attributes;
  readonly answered = (change: Answer<"close">): Attributes => changeAnswer(change);

  constructor(id: ChangeRequest.ChangeRequestId) {
    const owned = Schema.decodeUnknownSync(ChangeRequest.ChangeRequestId)(
      Schema.encodeUnknownSync(ChangeRequest.ChangeRequestId)(id),
    );
    Object.freeze(owned);
    this.#ask = Object.freeze({ id: owned });
    this.attributes = Object.freeze({
      "kalfa.codehost.repository": owned.repository,
      "vcs.change.id": String(owned.number),
    });
    Object.freeze(this);
  }

  static {
    closeAskOf = (write) => write.#ask;
    Object.freeze(this.prototype);
    Object.freeze(this);
  }
}

/**
 * A frozen write that posts a note on a change request, on its own: it never closes the request and never reads it. Its attributes name the
 * repository and the number only, never the note.
 */
export class CloseNoteWrite {
  readonly #ask: Ask<"closeNote">;
  readonly name = "closeNote" as const;
  readonly attributes: Attributes;
  /** What a record and the span keep of an answer: the comment's id and link. */
  readonly answered = (comment: Comment.Posted): Attributes => ({
    "kalfa.codehost.comment.id": comment.id,
    "kalfa.codehost.comment.link": comment.link,
  });

  constructor(id: ChangeRequest.ChangeRequestId, note: Comment.Text) {
    const owned = Schema.decodeUnknownSync(ChangeRequest.ChangeRequestId)(
      Schema.encodeUnknownSync(ChangeRequest.ChangeRequestId)(id),
    );
    Object.freeze(owned);
    this.#ask = Object.freeze({ id: owned, note: Schema.decodeUnknownSync(Comment.Text)(note) });
    this.attributes = Object.freeze({
      "kalfa.codehost.repository": owned.repository,
      "vcs.change.id": String(owned.number),
    });
    Object.freeze(this);
  }

  static {
    closeNoteAskOf = (write) => write.#ask;
    Object.freeze(this.prototype);
    Object.freeze(this);
  }
}

/** A frozen write that sets one named check on a commit. */
export class PostCheckWrite {
  readonly #ask: Ask<"postCheck">;
  readonly name = "postCheck" as const;
  readonly attributes: Attributes;
  readonly answered = (check: Check.Check): Attributes => ({
    "kalfa.codehost.check.state": check.state,
  });

  constructor(repository: RepositoryPath, commit: CommitId, post: Check.CheckPost) {
    const targetRepository = Schema.decodeUnknownSync(RepositoryPath)(repository);
    const targetCommit = Schema.decodeUnknownSync(CommitId)(commit);
    const owned = Schema.decodeUnknownSync(Check.CheckPost)(post);
    this.#ask = Object.freeze({
      repository: targetRepository,
      commit: targetCommit,
      post: Object.freeze(owned),
    });
    this.attributes = Object.freeze({
      "kalfa.codehost.repository": targetRepository,
      "vcs.ref.head.revision": targetCommit,
    });
    Object.freeze(this);
  }

  static {
    postCheckAskOf = (write) => write.#ask;
    Object.freeze(this.prototype);
    Object.freeze(this);
  }
}

/** A frozen write that puts one change request in the merge queue, at one commit. Its attributes never name the request or the terms. */
export class QueueWrite {
  readonly #ask: QueueAsk;
  readonly name = "queue" as const;
  readonly attributes: Attributes;
  readonly answered = (): Attributes => ({});

  constructor(ask: QueueAsk) {
    const owned = ownedQueue(ask);
    this.#ask = owned;
    this.attributes = Object.freeze({
      "kalfa.codehost.repository": owned.change.repository,
      "vcs.change.id": String(owned.change.number),
      "vcs.ref.head.revision": owned.expected,
    });
    Object.freeze(this);
  }

  static {
    queueAskOf = (write) => write.#ask;
    Object.freeze(this.prototype);
    Object.freeze(this);
  }
}

/** A frozen write that takes one entry out of the merge queue. Its attributes never name a request, nor the account that took it out. */
export class WithdrawWrite {
  readonly #ask: WithdrawAsk;
  readonly name = "withdraw" as const;
  readonly attributes: Attributes;
  /** What a record and the span keep of an answer: which of the three it is. */
  readonly answered = (withdrawal: ChangeRequest.Withdrawal): Attributes => ({
    "kalfa.codehost.withdrawal": withdrawal._tag.toLowerCase(),
  });

  constructor(ask: WithdrawAsk) {
    const owned = ownedWithdraw(ask);
    this.#ask = owned;
    this.attributes = Object.freeze({
      "kalfa.codehost.repository": owned.change.repository,
      "vcs.change.id": String(owned.change.number),
      "vcs.ref.head.revision": owned.commit,
    });
    Object.freeze(this);
  }

  static {
    withdrawAskOf = (write) => write.#ask;
    Object.freeze(this.prototype);
    Object.freeze(this);
  }
}

/** Each kind's write class and the reader of its ask: the one place that ties a kind to its class. */
interface Classes {
  readonly deleteBranch: DeleteBranchWrite;
  readonly commit: CommitWrite;
  readonly comment: CommentWrite;
  readonly open: OpenWrite;
  readonly close: CloseWrite;
  readonly closeNote: CloseNoteWrite;
  readonly postCheck: PostCheckWrite;
  readonly queue: QueueWrite;
  readonly withdraw: WithdrawWrite;
}

/**
 * A change to the host, as a value, of one kind. `name` is the kind and `attributes` what was asked, known before the answer; `answered(answer)` is what came back, as plain values. Nothing else on a write is reachable: its ask is carried out only by a writer of its kind. A write is frozen when made, so a record of it says what its writer asks the host, whatever happens to it after.
 *
 * @category models
 */
export type Write<K extends Name> = Classes[K];

/** The reader of each kind's ask, and of what a record keeps of its answer. */
const askOf: { readonly [K in Name]: (write: Write<K>) => Ask<K> } = {
  deleteBranch: (write) => deletionAskOf(write),
  // A fresh copy for each call, made inside the writer's `Effect.suspend`, so each run of a write is handed the ask as made.
  commit: (write) => ownedCommit(commitAskOf(write)),
  comment: (write) => commentAskOf(write),
  open: (write) => openAskOf(write),
  close: (write) => closeAskOf(write),
  closeNote: (write) => closeNoteAskOf(write),
  postCheck: (write) => postCheckAskOf(write),
  queue: (write) => queueAskOf(write),
  withdraw: (write) => withdrawAskOf(write),
};

const answeredOf: { readonly [K in Name]: (write: Write<K>, answer: Answer<K>) => Attributes } = {
  deleteBranch: (write) => write.answered(),
  commit: (write, answer) => write.answered(answer),
  comment: (write, answer) => write.answered(answer),
  open: (write, answer) => write.answered(answer),
  close: (write, answer) => write.answered(answer),
  closeNote: (write, answer) => write.answered(answer),
  postCheck: (write, answer) => write.answered(answer),
  queue: (write) => write.answered(),
  withdraw: (write, answer) => write.answered(answer),
};

/**
 * The constructors of a write: a host commit, a branch deletion, a comment, opening or closing a change request, a close note, posting a check, queueing a change request, or taking its entry out of the queue. Frozen, so no program can re-point them for the
 * code that runs after it.
 *
 * @category constructors
 */
export const Write = Object.freeze({
  /** Deletes one branch after checking its expected commit. */
  deleteBranch: (
    repository: RepositoryPath,
    branch: BranchName,
    expected: CommitId,
  ): Write<"deleteBranch"> => new DeleteBranchWrite(repository, branch, expected),
  /** Makes a host commit and answers its id. */
  commit: (ask: HostCommit.HostCommit): Write<"commit"> => new CommitWrite(ask),
  /** Posts a comment on a change request or an issue and answers the comment's id and link. */
  comment: (on: Comment.Target, text: Comment.Text): Write<"comment"> =>
    new CommentWrite({ on, text }),
  /** Opens a change request and answers the Draft or Open request. */
  open: (repository: RepositoryPath, ask: ChangeRequest.OpenAsk): Write<"open"> =>
    new OpenWrite(repository, ask),
  /** Closes a change request and answers the Closed request. It posts nothing: a note is `closeNote`. */
  close: (id: ChangeRequest.ChangeRequestId): Write<"close"> => new CloseWrite(id),
  /** Posts a note on a change request, and only that: it neither closes nor reads the request. Answers the comment's id and link. */
  closeNote: (id: ChangeRequest.ChangeRequestId, note: Comment.Text): Write<"closeNote"> =>
    new CloseNoteWrite(id, note),
  /** Posts a check on a commit and answers the check just put there. */
  postCheck: (
    repository: RepositoryPath,
    commit: CommitId,
    post: Check.CheckPost,
  ): Write<"postCheck"> => new PostCheckWrite(repository, commit, post),
  /** Puts a change request in the merge queue at one commit, under the caller's terms and the host's rule, and answers its entry. */
  queue: (ask: QueueAsk): Write<"queue"> => new QueueWrite(ask),
  /** Takes the entry one queue ask made, or may still make, out of the merge queue, and answers what came of it. */
  withdraw: (ask: WithdrawAsk): Write<"withdraw"> => new WithdrawWrite(ask),
});

/**
 * A layer's writer of one kind, over the layer's own adapter function: one span `codehost.<name>` for each write, with the write's attributes, and what `answered` gives of the answer only on success. It hands the adapter each write once and never retries, since only the caller knows if a retry is safe.
 *
 * **Details**
 *
 * The adapter is held only here, so a writer taken from one layer writes only to that layer's host, wherever it runs. No entry point exports this, so a program writes only through the writers its context holds. The writer is frozen when made, so no program re-points its `write` for the code after it.
 *
 * The span's attributes follow OpenTelemetry's version control names where they exist (`vcs.change.id`, `vcs.ref.head.name`, `vcs.ref.base.revision`, `vcs.ref.head.revision`) and `kalfa.codehost.*` where they do not. No path, message, comment text, check name, check summary or file content is ever an attribute.
 *
 * @category constructors
 */
export const writerOf = <K extends Name>(kind: K, adapter: Adapter<K>): Writer<K> =>
  Object.freeze({
    write: (write: Write<K>) =>
      // A write of another class fails `askOf`'s `#` read, so it dies here and the host is asked nothing.
      Effect.suspend(() => adapter(askOf[kind](write))).pipe(
        Effect.tap((answer) => Effect.annotateCurrentSpan(answeredOf[kind](write, answer))),
        Effect.withSpan(`codehost.${write.name}`, { attributes: write.attributes }),
      ),
  });
