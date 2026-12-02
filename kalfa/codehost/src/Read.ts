/**
 * A question to the host as a value, whose answer has its own type, and the typed functions an adapter fills to answer it.
 *
 * **Details**
 *
 * An adapter fills `Reads`, one typed function for each kind of read: it never switches on a kind and never casts. Each `Read` constructor uses its own function, so every type comes from a signature. The core counts each list against the settings' limit before ordering change requests or folding check candidates. Reviews and checks arrive in host order for the exact target asked.
 */
import type { CommitId } from "@kalfa/git/CommitId";
import { Effect, Option } from "effect";
import type * as ChangeRequest from "./ChangeRequest.ts";
import * as Check from "./Check.ts";
import { HostUnreadable, TooMany, type ReadError } from "./Errors.ts";
import type { HostSettings } from "./HostSettings.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import * as Review from "./Review.ts";
import type * as Settings from "./Settings.ts";

/**
 * The kind of a read, as the span names it.
 *
 * @category models
 */
export type Name = "changeRequest" | "changeRequests" | "reviews" | "checks" | "hostSettings";

/**
 * What an adapter fills: one typed function for each kind of read. `most` lets a list read stop paging past `most` and one.
 *
 * @category models
 */
export interface Reads {
  readonly hostSettings: (repository: RepositoryPath) => Effect.Effect<HostSettings, ReadError>;
  readonly changeRequest: (
    id: ChangeRequest.ChangeRequestId,
  ) => Effect.Effect<Option.Option<ChangeRequest.ChangeRequest>, ReadError>;
  readonly changeRequests: (
    repository: RepositoryPath,
    filter: ChangeRequest.Filter,
    most: Settings.Most,
  ) => Effect.Effect<ReadonlyArray<ChangeRequest.ChangeRequest>, ReadError>;
  /** Answered, still-present reviews of this change request, oldest first. */
  readonly reviews: (
    id: ChangeRequest.ChangeRequestId,
    most: Settings.Most,
  ) => Effect.Effect<ReadonlyArray<Review.Review>, ReadError>;
  /** Candidates on this repository commit, oldest first, before folding repeated names. */
  readonly checks: (
    repository: RepositoryPath,
    commit: CommitId,
    most: Settings.Most,
  ) => Effect.Effect<ReadonlyArray<Check.Check>, ReadError>;
}

const STATE: Readonly<Record<ChangeRequest.ChangeRequest["_tag"], string>> = {
  Draft: "wip",
  Open: "open",
  Merged: "merged",
  Closed: "closed",
};

/**
 * A question to the host, as a value, whose answer has its own type. Only its own constructors make one.
 *
 * **Details**
 *
 * `name` is the kind of read and `attributes` the span's attributes known before the answer. `from` asks an adapter's `Reads` with the settings' limit and checks the answer; the answer's own span attributes (whether it was found, its state, its count) are written inside it, so they land on the span of `CodeHost.get`.
 *
 * @category models
 */
export class Read<out A> {
  // The function is a `#` member, so no object made by hand can match a `Read`: only the constructors below make one.
  readonly #from: (reads: Reads, most: Settings.Most) => Effect.Effect<A, ReadError>;
  readonly name: Name;
  readonly attributes: Readonly<Record<string, string>>;

  private constructor(
    name: Name,
    attributes: Readonly<Record<string, string>>,
    from: (reads: Reads, most: Settings.Most) => Effect.Effect<A, ReadError>,
  ) {
    this.name = name;
    this.attributes = attributes;
    this.#from = from;
  }

  /** Asks an adapter's `Reads` with the settings' limit, and checks the answer is about what was asked. */
  from(reads: Reads, most: Settings.Most): Effect.Effect<A, ReadError> {
    return this.#from(reads, most);
  }

  /** Reads the complete settings for one repository. */
  static hostSettings(repository: RepositoryPath): Read<HostSettings> {
    return new Read("hostSettings", { "kalfa.codehost.repository": repository }, (reads) =>
      reads.hostSettings(repository),
    );
  }

  /** Reads one change request: none when the host has none. An answer for another id fails `HostUnreadable`. */
  static changeRequest(id: ChangeRequest.ChangeRequestId): Read<Option.Option<ChangeRequest.ChangeRequest>> {
    return new Read(
      "changeRequest",
      { "kalfa.codehost.repository": id.repository, "vcs.change.id": String(id.number) },
      (reads) =>
        Effect.gen(function* () {
          const found = yield* reads.changeRequest(id);

          if (Option.isNone(found)) {
            yield* Effect.annotateCurrentSpan({ "kalfa.codehost.found": false });

            return found;
          }

          if (found.value.id.repository !== id.repository || found.value.id.number !== id.number) {
            return yield* new HostUnreadable({});
          }

          yield* Effect.annotateCurrentSpan({
            "kalfa.codehost.found": true,
            "vcs.change.state": STATE[found.value._tag],
          });

          return found;
        }),
    );
  }

  /** Reads a repository's change requests that pass the filter, ordered by number. A list past the settings' limit fails `TooMany`, and an item of another repository, or one the filter does not pass, fails `HostUnreadable`. */
  static changeRequests(
    repository: RepositoryPath,
    filter: ChangeRequest.Filter,
  ): Read<ReadonlyArray<ChangeRequest.ChangeRequest>> {
    return new Read("changeRequests", { "kalfa.codehost.repository": repository }, (reads, most) =>
      Effect.gen(function* () {
        const items = yield* reads.changeRequests(repository, filter, most);

        if (items.length > most) {
          return yield* new TooMany({ most });
        }

        if (items.some((each) => each.id.repository !== repository || !filter.matches(each))) {
          return yield* new HostUnreadable({});
        }

        yield* Effect.annotateCurrentSpan({ "kalfa.codehost.count": items.length });

        return items.toSorted((a, b) => a.id.number - b.id.number);
      }),
    );
  }

  /** Reads all surviving answers on this change request, in host order. */
  static reviews(id: ChangeRequest.ChangeRequestId): Read<Review.ReviewList> {
    return new Read(
      "reviews",
      { "kalfa.codehost.repository": id.repository, "vcs.change.id": String(id.number) },
      (reads, most) =>
        Effect.gen(function* () {
          const candidates = yield* reads.reviews(id, most);
          if (candidates.length > most) return yield* new TooMany({ most });

          const reviews = new Review.ReviewList({ reviews: candidates });
          yield* Effect.annotateCurrentSpan({ "kalfa.codehost.count": reviews.reviews.length });
          return reviews;
        }),
    );
  }

  /** Reads the newest check of each exact name on this repository commit. */
  static checks(repository: RepositoryPath, commit: CommitId): Read<Check.CheckSet> {
    return new Read(
      "checks",
      { "kalfa.codehost.repository": repository, "vcs.ref.head.revision": commit },
      (reads, most) =>
        Effect.gen(function* () {
          const candidates = yield* reads.checks(repository, commit, most);
          if (candidates.length > most) return yield* new TooMany({ most });

          const checks = Check.CheckSet.from(candidates);
          yield* Effect.annotateCurrentSpan({ "kalfa.codehost.count": checks.checks.length });
          return checks;
        }),
    );
  }
}
