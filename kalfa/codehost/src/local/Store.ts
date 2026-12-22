/**
 * The local host's SQLite store: its three tables, the rows they hold as Effect Schema JSON, and the one transaction each write takes.
 *
 * **Details**
 *
 * A change request's row is the change request without `newest`, which Git's patch set refs hold. A review row holds its change request's
 * id and a check row its repository and commit, so every row is checked against its key when read: a row that does not decode, holds a
 * field it should not, or names another key is `HostUnreadable`, never absence. The tables are made only in an untouched file, and a
 * used file that lacks any of them is `HostUnreadable`; an app's own tables beside them are its business. A throw of the database is
 * `HostUnavailable`: nothing was written.
 */
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { Effect, Option, Redacted, Result, Schema } from "effect";

import * as Author from "../Author.ts";
import * as ChangeRequest from "../ChangeRequest.ts";
import * as Check from "../Check.ts";
import { AlreadyOpen, HostUnavailable, HostUnreadable } from "../Errors.ts";
import { RepositoryPath } from "../RepositoryPath.ts";
import * as Review from "../Review.ts";
import type { Database } from "./index.ts";

// The fields every stored change request has: all of a change request's but `newest`.
const fields = {
  id: ChangeRequest.ChangeRequestId,
  source: ChangeRequest.SourceBranch,
  target: Ref.BranchName,
  title: Schema.String,
  description: Schema.String,
  author: Author.Author,
};

/**
 * Schema for a stored change request: a change request in one of its four states, without its newest commit.
 *
 * @category models
 */
export const Row = Schema.Union([
  Schema.TaggedStruct("Draft", fields),
  Schema.TaggedStruct("Open", fields),
  Schema.TaggedStruct("Merged", { ...fields, mergedAs: CommitId }),
  Schema.TaggedStruct("Closed", fields),
]);

export type Row = typeof Row.Type;

/** Whether a stored change request is live: a draft or open, so its source branch still makes patch sets. */
export const isLive = (row: Row): boolean => row._tag === "Draft" || row._tag === "Open";

/** The change request a row and its newest commit make. */
export const changeOf = (row: Row, newest: CommitId): ChangeRequest.ChangeRequest => {
  switch (row._tag) {
    case "Draft": {
      const { _tag, ...rest } = row;
      return new ChangeRequest.Draft({ ...rest, newest });
    }
    case "Open": {
      const { _tag, ...rest } = row;
      return new ChangeRequest.Open({ ...rest, newest });
    }
    case "Merged": {
      const { _tag, ...rest } = row;
      return new ChangeRequest.Merged({ ...rest, newest });
    }
    case "Closed": {
      const { _tag, ...rest } = row;
      return new ChangeRequest.Closed({ ...rest, newest });
    }
  }
};

const ReviewRow = Schema.Struct({ id: ChangeRequest.ChangeRequestId, review: Review.Review });

const CheckRow = Schema.Struct({
  repository: RepositoryPath,
  commit: CommitId,
  check: Check.Check,
});

/** A stored row is not a row of its key: a throw inside a transaction that rolls it back and reads as `HostUnreadable`. */
class Unreadable extends Error {}

const json = <S extends Schema.Codec<unknown, unknown>>(schema: S) => {
  const codec = Schema.fromJsonString(Schema.toCodecJson(schema));
  const decode = Schema.decodeUnknownResult(codec, { onExcessProperty: "error" });

  return {
    encode: Schema.encodeSync(codec),
    // A row that does not decode is broken stored data.
    decode: (text: unknown): S["Type"] =>
      Result.getOrThrowWith(decode(text), () => new Unreadable()),
  };
};

const rows = json(Row);
const reviewRows = json(ReviewRow);
const checkRows = json(CheckRow);

const readNumber = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new Unreadable();
  }

  return value;
};

/** A stored change request, checked against the key it is stored under. */
const changeAt = (stored: Readonly<Record<string, unknown>>): Row => {
  const row = rows.decode(stored["row"]);

  if (
    row.id.repository !== stored["repository"] ||
    row.id.number !== readNumber(stored["number"])
  ) {
    throw new Unreadable();
  }

  return row;
};

// The one wrap of every database call: its span, a broken row as `HostUnreadable`, and any other throw as `HostUnavailable`.
const sql = <A>(body: () => A): Effect.Effect<A, HostUnavailable | HostUnreadable> =>
  Effect.try({
    try: body,
    catch: (thrown) =>
      thrown instanceof Unreadable
        ? new HostUnreadable({})
        : new HostUnavailable({ cause: Redacted.make(thrown) }),
  }).pipe(Effect.withSpan("codehost.local.store"));

const TABLES = ["changes", "checks", "reviews"];

/**
 * Opens the store in a database: it makes the tables in an untouched file, and checks that any used file holds all three.
 *
 * @category constructors
 */
export const open = (database: Database) => {
  const { run, transaction } = database;

  const ready = sql(() =>
    transaction(() => {
      // SQLite counts every schema change, a drop included, so only an untouched file is made a host's store.
      if (run("PRAGMA schema_version", [])[0]?.["schema_version"] !== 0) {
        const held = run(
          "SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN ('changes', 'reviews', 'checks') ORDER BY name",
          [],
        ).map((each) => each["name"]);

        if (held.join() !== TABLES.join()) {
          throw new Unreadable();
        }

        return;
      }

      run(
        "CREATE TABLE changes(repository TEXT NOT NULL, number INTEGER NOT NULL, row TEXT NOT NULL, PRIMARY KEY(repository, number)) STRICT",
        [],
      );
      run(
        "CREATE TABLE reviews(position INTEGER PRIMARY KEY, repository TEXT NOT NULL, number INTEGER NOT NULL, row TEXT NOT NULL) STRICT",
        [],
      );
      run("CREATE INDEX reviews_by_change ON reviews(repository, number)", []);
      run(
        "CREATE TABLE checks(position INTEGER PRIMARY KEY, repository TEXT NOT NULL, revision TEXT NOT NULL, name TEXT NOT NULL, row TEXT NOT NULL, UNIQUE(repository, revision, name)) STRICT",
        [],
      );
    }),
  );

  const changesIn = (repository: RepositoryPath): ReadonlyArray<Row> =>
    run("SELECT repository, number, row FROM changes WHERE repository = ? ORDER BY number", [
      repository,
    ]).map(changeAt);

  const store = {
    /** One change request, or none. */
    change: (id: ChangeRequest.ChangeRequestId) =>
      sql(() =>
        Option.map(
          Option.fromNullishOr(
            run("SELECT repository, number, row FROM changes WHERE repository = ? AND number = ?", [
              id.repository,
              id.number,
            ])[0],
          ),
          changeAt,
        ),
      ),
    /** Every change request of a repository, by number. */
    changes: (repository: RepositoryPath) => sql(() => changesIn(repository)),
    /**
     * Opens a change request in one transaction: `decide` reads every change request of the repository and gives the row to add with
     * the next number, or `AlreadyOpen`, and only a row is written.
     */
    open: (
      repository: RepositoryPath,
      decide: (
        held: ReadonlyArray<Row>,
        number: ChangeRequest.ChangeNumber,
      ) => Result.Result<Row, AlreadyOpen>,
    ) =>
      sql(() =>
        transaction(() => {
          const held = changesIn(repository);
          const number = ChangeRequest.ChangeNumber.make(
            held.reduce((most, each) => Math.max(most, each.id.number), 0) + 1,
          );
          const decided = decide(held, number);

          if (Result.isSuccess(decided)) {
            run("INSERT INTO changes(repository, number, row) VALUES(?, ?, ?)", [
              repository,
              number,
              rows.encode(decided.success),
            ]);
          }

          return decided;
        }),
      ),
    /** The reviews of a change request, in the order they were added. */
    reviews: (id: ChangeRequest.ChangeRequestId) =>
      sql(() =>
        run("SELECT row FROM reviews WHERE repository = ? AND number = ? ORDER BY position", [
          id.repository,
          id.number,
        ]).map((stored) => {
          const row = reviewRows.decode(stored["row"]);

          if (row.id.repository !== id.repository || row.id.number !== id.number) {
            throw new Unreadable();
          }

          return row.review;
        }),
      ),
    /** Adds a review of a change request. */
    addReview: (id: ChangeRequest.ChangeRequestId, review: Review.Review) =>
      sql(() =>
        transaction(() => {
          run("INSERT INTO reviews(repository, number, row) VALUES(?, ?, ?)", [
            id.repository,
            id.number,
            reviewRows.encode({ id, review }),
          ]);
        }),
      ),
    /** The checks of a repository's commit, one of each name, the one set last at the end. */
    checks: (repository: RepositoryPath, commit: CommitId) =>
      sql(() =>
        run(
          "SELECT name, row FROM checks WHERE repository = ? AND revision = ? ORDER BY position",
          [repository, commit],
        ).map((stored) => {
          const row = checkRows.decode(stored["row"]);

          if (
            row.repository !== repository ||
            row.commit !== commit ||
            row.check.name !== stored["name"]
          ) {
            throw new Unreadable();
          }

          return row.check;
        }),
      ),
    /** Sets the check of its name on a repository's commit: the one there before goes, and this one is the last set. */
    putCheck: (repository: RepositoryPath, commit: CommitId, check: Check.Check) =>
      sql(() =>
        transaction(() => {
          run("DELETE FROM checks WHERE repository = ? AND revision = ? AND name = ?", [
            repository,
            commit,
            check.name,
          ]);
          run("INSERT INTO checks(repository, revision, name, row) VALUES(?, ?, ?, ?)", [
            repository,
            commit,
            check.name,
            checkRows.encode({ repository, commit, check }),
          ]);
        }),
      ),
  };

  return Effect.as(ready, store);
};

export type Store = Effect.Success<ReturnType<typeof open>>;
