/**
 * One call of a synchronous SQLite, and one row read back, as every user of a `Database` inside a transaction's body reaches them: what the database threw,
 * and an answer that is no list, throw the storage's failure as a `Provider.Failed`; a row that does not decode throws a bad row. The SQLite ledger's draft
 * and the Ledger object's parked waits and follows both read their rows here, and the object's run each transaction of their own here.
 */
import { Effect, Redacted, Result, Schema } from "effect";

import { BadRow, type Failure, StorageFailed } from "../Errors.ts";
import type { Database, Value } from "../SqliteLedger.ts";
import * as Provider from "./provider.ts";

/** What a database past its types dies with: one that answers a Promise, a value that is no list, or runs a body more than once. */
export const NOT_SYNCHRONOUS =
  "a database is synchronous: its run answers a list of rows at once, and its transaction runs its body once and answers what the body returned";

/** The storage's failure, as a body throws it. */
export const storageFailed = (cause: unknown) =>
  new Provider.Failed({ failure: new StorageFailed({ cause: Redacted.make(cause) }) });

/** One call of the database, inside a body: what it threw is the storage's failure, and so is an answer that is no list. */
export const rowsOf = (
  database: Database,
  query: string,
  params: ReadonlyArray<Value>,
): ReadonlyArray<Readonly<Record<string, unknown>>> => {
  const answer = Result.try(() => database.run(query, params));

  if (Result.isFailure(answer)) {
    throw storageFailed(answer.failure);
  }

  if (!Array.isArray(answer.success)) {
    throw storageFailed(new Error(NOT_SYNCHRONOUS));
  }

  return answer.success;
};

/** One row read back, inside a body: a row that does not decode is a bad row. */
export const decoded = <A>(read: () => A): A => {
  const answer = Result.try(read);

  if (Result.isFailure(answer)) {
    throw new Provider.Failed({ failure: new BadRow({ cause: Redacted.make(answer.failure) }) });
  }

  return answer.success;
};

const isFailed = Schema.is(Provider.Failed);

/** `body` as one transaction: what the database threw is `StorageFailed`, and a row that did not read back `BadRow`, each with its hidden cause. */
export const atomically = <A>(database: Database, body: () => A): Effect.Effect<A, Failure> =>
  Effect.suspend(() => {
    const ran = Result.try(() => database.transaction(body));

    return Result.isSuccess(ran)
      ? Effect.succeed(ran.success)
      : Effect.fail(failureOf(ran.failure));
  });

/** What a transaction that threw answers: the failure a body threw as a `Provider.Failed`, or `StorageFailed` for what the database threw itself. */
export const failureOf = (thrown: unknown): Failure =>
  isFailed(thrown) ? thrown.failure : new StorageFailed({ cause: Redacted.make(thrown) });
