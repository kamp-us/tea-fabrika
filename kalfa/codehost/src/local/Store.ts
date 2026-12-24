/**
 * The local host's SQLite store: its six tables, the rows they hold as Effect Schema JSON, and the one transaction each write takes.
 *
 * **Details**
 *
 * A change request's row is the change request without `newest`, which Git's patch set refs hold. A review row holds its change request's
 * id, a check row its repository and commit, a rule row its repository and target branch, an entry row its request and change request, and a
 * review request's row its request, so every row is checked against its key when read: a row that does not decode, holds a field it should
 * not, or names another key is `HostUnreadable`, never absence. The tables are made in an untouched file. A file from before the host held
 * rules and a queue, or from before it held review requests, gains what it lacks; any other used file that lacks one is `HostUnreadable`. An
 * app's own tables beside them are its business. A throw of the database is `HostUnavailable`: nothing was written.
 */
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { Array as Arr, Effect, Option, Redacted, Result, Schema } from "effect";

import * as Author from "../Author.ts";
import * as ChangeRequest from "../ChangeRequest.ts";
import * as Check from "../Check.ts";
import { AlreadyOpen, HostUnavailable, HostUnreadable } from "../Errors.ts";
import { HostAccount } from "../HostAccount.ts";
import * as RefRule from "../RefRule.ts";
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

/** What a request to add a review asked for, kept for good: taking the review back leaves it. */
const ReviewRequestRow = Schema.Struct({
  request: Schema.String,
  change: ChangeRequest.ChangeRequestId,
  review: Review.Review,
});

export type ReviewRequestRow = typeof ReviewRequestRow.Type;

const CheckRow = Schema.Struct({
  repository: RepositoryPath,
  commit: CommitId,
  check: Check.Check,
});

const RuleRow = Schema.Struct({
  repository: RepositoryPath,
  target: Ref.BranchName,
  rule: RefRule.RefRule,
});

const entryFields = { entry: ChangeRequest.QueueEntry, terms: RefRule.Terms };

/** Who asked for an entry to be taken out, and under which request. */
const takerFields = { request: Schema.NonEmptyString, account: HostAccount };

/**
 * Schema for a stored queue entry. Three kinds hold the terms its ask came with: waiting; on its way, with the merge commit made of it and
 * the target commit that one is on, and with who asked to take it out meanwhile; or merged, kept so the host still knows which commit it
 * merged and answers the same request the same. One that was taken out is kept so its request makes no entry again. It names who did it, or
 * nulls when nobody knows.
 *
 * @category models
 */
export const EntryRow = Schema.Union([
  Schema.TaggedStruct("Queued", entryFields),
  Schema.TaggedStruct("Merging", {
    ...entryFields,
    as: CommitId,
    onto: CommitId,
    leaving: Schema.optionalKey(Schema.Struct(takerFields)),
    /** Another turn took this merge up on the same target, so no turn can say alone that it will not land. */
    again: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.TaggedStruct("Merged", { ...entryFields, as: CommitId }),
  Schema.TaggedStruct("Withdrawn", {
    entry: ChangeRequest.QueueEntry,
    request: Schema.NullOr(takerFields.request),
    account: Schema.NullOr(takerFields.account),
  }),
]);

export type EntryRow = typeof EntryRow.Type;

/** An entry still in the queue: neither merged nor taken out. */
export type WaitingRow = Extract<EntryRow, { readonly _tag: "Queued" | "Merging" }>;

export const isWaiting = (row: EntryRow): row is WaitingRow =>
  row._tag === "Queued" || row._tag === "Merging";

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

const changeRows = json(Row);
const reviewRows = json(ReviewRow);
const reviewRequestRows = json(ReviewRequestRow);
const checkRows = json(CheckRow);
const ruleRows = json(RuleRow);
const entryRows = json(EntryRow);

const readNumber = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new Unreadable();
  }

  return value;
};

/** A stored change request, checked against the key it is stored under. */
const changeAt = (stored: Readonly<Record<string, unknown>>): Row => {
  const row = changeRows.decode(stored["row"]);

  if (
    row.id.repository !== stored["repository"] ||
    row.id.number !== readNumber(stored["number"])
  ) {
    throw new Unreadable();
  }

  return row;
};

/** A stored queue entry, checked against the keys it is stored under. */
const entryAt = (stored: Readonly<Record<string, unknown>>): EntryRow => {
  const row = entryRows.decode(stored["row"]);
  const { change, request } = row.entry;

  if (
    request !== stored["request"] ||
    change.repository !== stored["repository"] ||
    change.number !== readNumber(stored["number"])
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

/**
 * The host's tables with what makes them, by the version of the host that brought them, oldest first: how many of these a file holds says how
 * old it is.
 */
const VERSIONS = [
  {
    tables: ["changes", "checks", "reviews"],
    statements: [
      "CREATE TABLE changes(repository TEXT NOT NULL, number INTEGER NOT NULL, row TEXT NOT NULL, PRIMARY KEY(repository, number)) STRICT",
      "CREATE TABLE reviews(position INTEGER PRIMARY KEY, repository TEXT NOT NULL, number INTEGER NOT NULL, row TEXT NOT NULL) STRICT",
      "CREATE INDEX reviews_by_change ON reviews(repository, number)",
      "CREATE TABLE checks(position INTEGER PRIMARY KEY, repository TEXT NOT NULL, revision TEXT NOT NULL, name TEXT NOT NULL, row TEXT NOT NULL, UNIQUE(repository, revision, name)) STRICT",
    ],
  },
  {
    tables: ["queue_entries", "ref_rules"],
    statements: [
      "CREATE TABLE ref_rules(repository TEXT NOT NULL, branch TEXT NOT NULL, row TEXT NOT NULL, PRIMARY KEY(repository, branch)) STRICT",
      "CREATE TABLE queue_entries(position INTEGER PRIMARY KEY, request TEXT NOT NULL UNIQUE, repository TEXT NOT NULL, number INTEGER NOT NULL, row TEXT NOT NULL) STRICT",
      "CREATE INDEX entries_by_repository ON queue_entries(repository)",
    ],
  },
  {
    // Beside `reviews` and not in it: `dismiss` takes a review's row away, and an older host refuses a review row with a new field.
    tables: ["review_requests"],
    statements: [
      "CREATE TABLE review_requests(request TEXT NOT NULL PRIMARY KEY, row TEXT NOT NULL) STRICT",
    ],
  },
];
const TABLES = VERSIONS.flatMap((each) => each.tables);

/**
 * Opens the store in a database: it makes the tables in an untouched file, adds what later versions brought to a file an older one made, and
 * checks that any other used file holds them all.
 *
 * @category constructors
 */
export const open = (database: Database) => {
  const { run, transaction } = database;

  const ready = sql(() =>
    transaction(() => {
      // SQLite counts every schema change, a drop included, so only an untouched file is made a host's store.
      const isUsed = run("PRAGMA schema_version", [])[0]?.["schema_version"] !== 0;
      const held = new Set(
        run(
          `SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN (${TABLES.map(() => "?").join()})`,
          TABLES,
        ).map((each) => each["name"]),
      );
      const whole = Arr.takeWhile(VERSIONS, (each) => each.tables.every((name) => held.has(name)));

      // A file an older host made holds whole versions, from the first on, and nothing of a later one.
      if (
        (isUsed && whole.length === 0) ||
        held.size !== whole.flatMap((each) => each.tables).length
      ) {
        throw new Unreadable();
      }

      for (const statement of VERSIONS.slice(whole.length).flatMap((each) => each.statements)) {
        run(statement, []);
      }
    }),
  );

  const changesIn = (repository: RepositoryPath): ReadonlyArray<Row> =>
    run("SELECT repository, number, row FROM changes WHERE repository = ? ORDER BY number", [
      repository,
    ]).map(changeAt);

  /** The rows as one transaction, or one read, sees them: each call throws when the database does or when a row is not its key's. */
  const rows = {
    /** One change request, or none. */
    change: (id: ChangeRequest.ChangeRequestId) =>
      Option.map(
        Option.fromNullishOr(
          run("SELECT repository, number, row FROM changes WHERE repository = ? AND number = ?", [
            id.repository,
            id.number,
          ])[0],
        ),
        changeAt,
      ),
    /** The reviews of a change request, in the order they were added, each with the position it is stored at. */
    reviews: (id: ChangeRequest.ChangeRequestId) =>
      run(
        "SELECT position, row FROM reviews WHERE repository = ? AND number = ? ORDER BY position",
        [id.repository, id.number],
      ).map((stored) => {
        const row = reviewRows.decode(stored["row"]);

        if (row.id.repository !== id.repository || row.id.number !== id.number) {
          throw new Unreadable();
        }

        return { position: readNumber(stored["position"]), review: row.review };
      }),
    /** What a request to add a review asked for, on any change request, or none. */
    reviewRequest: (request: string) =>
      Option.map(
        Option.fromNullishOr(
          run("SELECT row FROM review_requests WHERE request = ?", [request])[0],
        ),
        (stored) => {
          const row = reviewRequestRows.decode(stored["row"]);

          if (row.request !== request) {
            throw new Unreadable();
          }

          return row;
        },
      ),
    /** The checks of a repository's commit, one of each name, the one set last at the end. */
    checks: (repository: RepositoryPath, commit: CommitId) =>
      run("SELECT name, row FROM checks WHERE repository = ? AND revision = ? ORDER BY position", [
        repository,
        commit,
      ]).map((stored) => {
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
    /** The rule of a repository's target branch, or none. */
    rule: (repository: RepositoryPath, target: Ref.BranchName) =>
      Option.map(
        Option.fromNullishOr(
          run("SELECT row FROM ref_rules WHERE repository = ? AND branch = ?", [
            repository,
            target,
          ])[0],
        ),
        (stored) => {
          const row = ruleRows.decode(stored["row"]);

          if (row.repository !== repository || row.target !== target) {
            throw new Unreadable();
          }

          return row.rule;
        },
      ),
    /** The entry a request made, in any repository, or none. */
    entry: (request: string) =>
      Option.map(
        Option.fromNullishOr(
          run("SELECT request, repository, number, row FROM queue_entries WHERE request = ?", [
            request,
          ])[0],
        ),
        entryAt,
      ),
    /** Every entry of a repository, merged and taken out ones too, oldest first. */
    entries: (repository: RepositoryPath) =>
      run(
        "SELECT request, repository, number, row FROM queue_entries WHERE repository = ? ORDER BY position",
        [repository],
      ).map(entryAt),
    /** Puts a new state of a change request it holds. */
    putChange: (row: Row) =>
      run("UPDATE changes SET row = ? WHERE repository = ? AND number = ?", [
        changeRows.encode(row),
        row.id.repository,
        row.id.number,
      ]),
    /** Adds a review of a change request, as its newest. */
    addReview: (id: ChangeRequest.ChangeRequestId, review: Review.Review) =>
      run("INSERT INTO reviews(repository, number, row) VALUES(?, ?, ?)", [
        id.repository,
        id.number,
        reviewRows.encode({ id, review }),
      ]),
    /** Keeps what a request to add a review asked for. */
    addReviewRequest: (row: ReviewRequestRow) =>
      run("INSERT INTO review_requests(request, row) VALUES(?, ?)", [
        row.request,
        reviewRequestRows.encode(row),
      ]),
    /** Adds an entry, or puts a new state of the one its request made, in its place in the queue. */
    putEntry: (row: EntryRow) =>
      run(
        "INSERT INTO queue_entries(request, repository, number, row) VALUES(?, ?, ?, ?) ON CONFLICT(request) DO UPDATE SET row = excluded.row",
        [
          row.entry.request,
          row.entry.change.repository,
          row.entry.change.number,
          entryRows.encode(row),
        ],
      ),
  };

  const store = {
    /** Runs one body over the rows in one transaction: it sees one moment, and all it puts is there or none is. */
    atomically: <A>(body: (held: typeof rows) => A) => sql(() => transaction(() => body(rows))),
    /** One change request, or none. */
    change: (id: ChangeRequest.ChangeRequestId) => sql(() => rows.change(id)),
    /** Every change request of a repository, by number. */
    changes: (repository: RepositoryPath) => sql(() => changesIn(repository)),
    /**
     * Opens a change request in one transaction: `decide` reads every change request of the repository and gives the row to add, none
     * when the number it would have is taken, or `AlreadyOpen`, and only a row is written.
     */
    open: (
      repository: RepositoryPath,
      decide: (held: ReadonlyArray<Row>) => Result.Result<Option.Option<Row>, AlreadyOpen>,
    ) =>
      sql(() =>
        transaction(() => {
          const decided = decide(changesIn(repository));

          if (Result.isSuccess(decided) && Option.isSome(decided.success)) {
            run("INSERT INTO changes(repository, number, row) VALUES(?, ?, ?)", [
              repository,
              decided.success.value.id.number,
              changeRows.encode(decided.success.value),
            ]);
          }

          return decided;
        }),
      ),
    /** The reviews of a change request, in the order they were added. */
    reviews: (id: ChangeRequest.ChangeRequestId) =>
      sql(() => rows.reviews(id).map((each) => each.review)),
    /** What a request to add a review asked for, on any change request, or none. */
    reviewRequest: (request: string) => sql(() => rows.reviewRequest(request)),
    /** Takes back every review an account gave on a change request, and says whether there was one. */
    dismiss: (id: ChangeRequest.ChangeRequestId, reviewer: HostAccount["id"]) =>
      sql(() =>
        transaction(() => {
          const given = rows.reviews(id).filter((each) => each.review.reviewer.id === reviewer);

          for (const { position } of given) {
            run("DELETE FROM reviews WHERE position = ?", [position]);
          }

          return given.length > 0;
        }),
      ),
    /** The checks of a repository's commit, one of each name, the one set last at the end. */
    checks: (repository: RepositoryPath, commit: CommitId) =>
      sql(() => rows.checks(repository, commit)),
    /** The rule of a repository's target branch, or none. */
    rule: (repository: RepositoryPath, target: Ref.BranchName) =>
      sql(() => rows.rule(repository, target)),
    /** Puts the rule of a repository's target branch in place of the one before. */
    putRule: (repository: RepositoryPath, target: Ref.BranchName, rule: RefRule.RefRule) =>
      sql(() =>
        transaction(() => {
          run("INSERT OR REPLACE INTO ref_rules(repository, branch, row) VALUES(?, ?, ?)", [
            repository,
            target,
            ruleRows.encode({ repository, target, rule }),
          ]);
        }),
      ),
    /** Every entry of a repository, merged and taken out ones too, oldest first. */
    entries: (repository: RepositoryPath) => sql(() => rows.entries(repository)),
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

/** What a transaction's body reads and puts. */
export type Rows = Parameters<Parameters<Store["atomically"]>[0]>[0];
