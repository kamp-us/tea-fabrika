/**
 * A question to the host as a value, whose answer has its own type, and the typed functions an adapter fills to answer it.
 *
 * **Details**
 *
 * An adapter fills `Reads`, one typed function for each kind of read: it never switches on a kind and never casts. Each `Read` constructor is one line over its own function, so every type comes from a signature. The core checks each answer is about what was asked, counts a list against the settings' limit and orders it by number, so every adapter fails the same way and the same answer is equal.
 */
import { Effect, Option } from "effect";
import type * as ChangeRequest from "./ChangeRequest.ts";
import { HostUnreadable, TooMany, type ReadError } from "./Errors.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import type * as Settings from "./Settings.ts";

/**
 * The kind of a read, as the span names it.
 *
 * @category models
 */
export type Name = "changeRequest" | "changeRequests";

/**
 * What an adapter fills: one typed function for each kind of read. `most` lets a list read stop paging past `most` and one.
 *
 * @category models
 */
export interface Reads {
  readonly changeRequest: (
    id: ChangeRequest.ChangeRequestId,
  ) => Effect.Effect<Option.Option<ChangeRequest.ChangeRequest>, ReadError>;
  readonly changeRequests: (
    repository: RepositoryPath,
    filter: ChangeRequest.Filter,
    most: Settings.Most,
  ) => Effect.Effect<ReadonlyArray<ChangeRequest.ChangeRequest>, ReadError>;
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
}
