/**
 * The Ledger service: append an entry, read a stream back, and run a step of reads and appends as one transaction.
 *
 * **Details**
 *
 * There is no append without an id: the writer makes it, so a writer that lost its answer sends the same entry again and gets the first answer. The memory
 * ledger is `@kalfa/ledger/memory` and the laws every provider passes are `@kalfa/ledger/test`.
 */
import { type Array as Arr, Context, type Effect, type Option, type Result, type Stream } from "effect";
import type { Entry, NewEntry, Placed, Position, Revision } from "./Entry.ts";
import type { EntryId } from "./EntryId.ts";
import type { BadEntry, EmptyTypes, Failure, IdReused, Refusal, TooBig } from "./Errors.ts";

/**
 * What an append may be told: the revision of the stream's head the writer read. The entry is kept only while the head is still there. Left out, there is no check.
 *
 * @category models
 */
export interface AppendOptions {
  readonly expectedRevision?: Revision;
}

/**
 * What a read may be told: the entry types to keep. Left out, every entry; given, at least one. A list that is empty anyway, from a caller that no type holds, fails the read with `EmptyTypes`.
 *
 * @category models
 */
export interface ReadOptions {
  readonly types?: Arr.NonEmptyReadonlyArray<string>;
}

/**
 * A stream's head: the revision and the position of its newest entry. A stream with no entry has `{ revision: 0, position: 0 }`.
 *
 * @category models
 */
export interface Head {
  readonly revision: Revision;
  readonly position: Position;
}

/**
 * What a transaction's step may do. Each call answers at once, from the log as the step has left it so far, so the step sees its own appends. The handle works
 * only while the step runs: a call after the step returned throws an `Error` naming the call. A read whose `after` or `types` is bad throws an `Error` naming it.
 * `append` answers a `Result`, so a refused append is a value the step reads; a step that must keep none of its appends throws, as the Ledger's `transaction` says.
 *
 * @category models
 */
export interface Transaction {
  readonly read: (stream: string, after: Revision, options?: ReadOptions) => ReadonlyArray<Entry>;
  readonly get: (stream: string, id: EntryId) => Option.Option<Entry>;
  readonly head: (stream: string) => Head;
  readonly append: (
    stream: string,
    id: EntryId,
    entry: NewEntry,
  ) => Result.Result<Placed, BadEntry | TooBig | IdReused>;
}

/**
 * A transaction's step: a plain function of the handle. A step that answers a `Promise` is no step, so its answer type is `never`. A helper generic in its step's
 * answer types its parameter with this, and hands it on to `transaction` as it is.
 *
 * @category models
 */
export type Step<A> = (tx: Transaction) => A extends PromiseLike<unknown> ? never : A;

/**
 * The Ledger.
 *
 * @category services
 */
export class Ledger extends Context.Service<
  Ledger,
  {
    readonly append: (
      stream: string,
      id: EntryId,
      entry: NewEntry,
      options?: AppendOptions,
    ) => Effect.Effect<Placed, Refusal | Failure>;
    readonly read: (
      stream: string,
      after: Revision,
      options?: ReadOptions,
    ) => Stream.Stream<Entry, EmptyTypes | Failure>;
    /**
     * Runs a plain, synchronous step on the log and keeps every append it made when the step returns, and none when it throws. The answer is what the step
     * returned. A thrown refusal fails the transaction with it; anything else thrown dies. A step that answers a `Promise` or an `Effect` dies, and keeps nothing.
     * A step may not call the ledger itself: a plain `append` or `transaction` of the same ledger made while a step runs dies, and so does the transaction around it,
     * keeping nothing.
     */
    readonly transaction: <A>(step: Step<A>) => Effect.Effect<A, Refusal | Failure>;
  }
>()("@kalfa/ledger/Ledger") {}
