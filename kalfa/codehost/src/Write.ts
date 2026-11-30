/**
 * A change to the host as a value, whose answer and failures have their own types, and the typed functions an adapter fills to carry it out.
 *
 * **Details**
 *
 * An adapter fills `Writes`, one typed function for each kind of write: it never switches on a kind and never casts. Each `Write` constructor is one line over its own function, so every type comes from a signature. A write's `name` and `attributes` are known before the answer and hold no path, message or file content, so an app can record each write from them and its answer.
 */
import type { CommitId } from "@kalfa/git/CommitId";
import { Effect } from "effect";
import type { WriteError } from "./Errors.ts";
import type * as HostCommit from "./HostCommit.ts";

/**
 * The kind of a write, as the span names it.
 *
 * @category models
 */
export type Name = "commit";

/**
 * What an adapter fills: one typed function for each kind of write.
 *
 * @category models
 */
export interface Writes {
  readonly commit: (ask: HostCommit.HostCommit) => Effect.Effect<CommitId, HostCommit.Failure | WriteError>;
}

/**
 * A change to the host, as a value, with its own answer and failures. Only its own constructors make one.
 *
 * **Details**
 *
 * `name` is the kind of write and `attributes` the span's attributes known before the answer. `to` carries it out with an adapter's `Writes`; an attribute of the answer, such as the new commit, is written inside it, so it lands on the span of `Writer.write` only on success.
 *
 * @category models
 */
export class Write<out A, out E> {
  // The function is a `#` member, so no object made by hand can match a `Write`: only the constructors below make one.
  readonly #to: (writes: Writes) => Effect.Effect<A, E | WriteError>;
  readonly name: Name;
  readonly attributes: Readonly<Record<string, string | number | boolean>>;

  private constructor(
    name: Name,
    attributes: Readonly<Record<string, string | number | boolean>>,
    to: (writes: Writes) => Effect.Effect<A, E | WriteError>,
  ) {
    this.name = name;
    this.attributes = attributes;
    this.#to = to;
  }

  /** Carries the write out with an adapter's `Writes`. */
  to(writes: Writes): Effect.Effect<A, E | WriteError> {
    return this.#to(writes);
  }

  /** Makes a host commit and answers its id. On success it writes the new commit on the span as `vcs.ref.head.revision`. */
  static commit(ask: HostCommit.HostCommit): Write<CommitId, HostCommit.Failure> {
    return new Write(
      "commit",
      {
        "kalfa.codehost.repository": ask.repository,
        "vcs.ref.head.name": ask.on.branch,
        "vcs.ref.base.revision": ask.on.parent,
        "kalfa.codehost.branch.new": ask.on._tag === "NewBranch",
        "kalfa.codehost.changes": ask.changes.size,
      },
      (writes) =>
        writes.commit(ask).pipe(Effect.tap((id) => Effect.annotateCurrentSpan({ "vcs.ref.head.revision": id }))),
    );
  }
}
