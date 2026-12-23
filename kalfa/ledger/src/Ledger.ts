/**
 * The Ledger service: append an entry, read a stream back, wait for a stream to grow, follow a stream, list the streams, and run a step of reads and appends as one
 * transaction. The `RemoteLedger` is the same Ledger without the transaction, as a client reaches it over a connection (decision 1878).
 *
 * **Details**
 *
 * There is no append without an id: the writer makes it, so a writer that lost its answer sends the same entry again and gets the first answer. Read code asks
 * for the `RemoteLedger`, so it runs the same in the app and in a command; a layer that gives the Ledger gives the `RemoteLedger` too, as the same ledger. The
 * memory ledger is `@kalfa/ledger/memory`. The laws every provider passes live in the package's own tests.
 */
import {
  type Array as Arr,
  Context,
  type Effect,
  type Option,
  type Result,
  type Stream,
} from "effect";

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
 * What a step's read may be told: a read's `types`, and `limit`, the most rows it takes from storage, a whole number from 1. Left out, one page; above a
 * page, one page: a step's read never takes more.
 *
 * @category models
 */
export interface StepReadOptions extends ReadOptions {
  readonly limit?: number;
}

/**
 * One page of a step's read: at most one page of the stream's entries after a revision, of the types asked for, and `next`, the revision to read after
 * next. `next` is none once the page reaches the stream's head. A page may hold no entries and still have a `next`, when none of the rows it took has a
 * type asked for.
 *
 * @category models
 */
export interface Page {
  readonly entries: ReadonlyArray<Entry>;
  readonly next: Option.Option<Revision>;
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
 * only while the step runs: a call after the step returned throws an `Error` naming the call. A read answers one page: a step that needs more reads again
 * after the page's `next`, and each read sees the step's appends made before it (decision 3423). A read whose `after`, `types`, `limit` or `options` is
 * bad throws an `Error` naming it; an id no append would take gets none.
 * `append` answers a `Result`, so a refused append is a value the step reads; a step that must keep none of its appends throws, as the Ledger's `transaction` says.
 *
 * @category models
 */
export interface Transaction {
  readonly read: (stream: string, after: Revision, options?: StepReadOptions) => Page;
  readonly get: (stream: string, id: EntryId) => Option.Option<Entry>;
  readonly head: (stream: string) => Head;
  readonly append: (
    stream: string,
    id: EntryId,
    entry: NewEntry,
  ) => Result.Result<Placed, BadEntry | TooBig | IdReused>;
}

/**
 * The stream revision committed before this atomic change, and a key unique to this provider. A reader that keeps what it worked out from a stream may keep
 * it up to `committed`, under `ledger`, and next time read only what follows: a step's own appends may still be lost. Only valid inside this step or admission.
 * Without it, read the whole stream.
 *
 * @category models
 */
export type Prefix = (stream: string) => {
  readonly ledger: object;
  readonly committed: Revision;
};

/**
 * A transaction's step: a plain function of the handle, and of what was committed before it. A step that answers a `Promise` is no step, so its answer type is `never`. A helper generic in its step's
 * answer types its parameter with this, and hands it on to `transaction` as it is.
 *
 * @category models
 */
export type Step<A> = (
  tx: Transaction,
  prefix?: Prefix,
) => A extends PromiseLike<unknown> ? never : A;

/**
 * The Ledger as a client reaches it over a connection: append, read, wait, follow and streams, and no transaction (decision 1878). A package's read code asks for this,
 * so it runs the same in the app and in a command. A layer that gives the Ledger gives this too, as the same ledger.
 *
 * @category services
 */
export class RemoteLedger extends Context.Service<
  RemoteLedger,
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
     * Answers a revision past `after` once the stream has grown past it, at once when it already has. It answers only once the entry is kept, and an append
     * never waits on it. It ends otherwise only when its caller interrupts it, so a caller that must not wait long bounds it with `Effect.timeout`.
     */
    readonly wait: (stream: string, after: Revision) => Effect.Effect<Revision, Failure>;
    /**
     * Every entry of the stream past `after`, oldest first, each once: those kept before it started, then each new one once it is kept. It never ends by
     * itself; its caller stops it by interrupting it. A stream name no append would take gives nothing and never ends. An `after` past the types dies with
     * the Ledger's own text, as `read` does. A caller that lost its follow follows again from the revision of the last entry it got, and misses nothing.
     */
    readonly follow: (stream: string, after: Revision) => Stream.Stream<Entry, Failure>;
    /** The names of the streams that hold an entry and start with `prefix`, each once, in no promised order. The empty prefix lists every stream. */
    readonly streams: (prefix: string) => Stream.Stream<string, Failure>;
  }
>()("@kalfa/ledger/Ledger.RemoteLedger") {}

/**
 * The Ledger: everything a `RemoteLedger` has, and a transaction.
 *
 * @category services
 */
export class Ledger extends Context.Service<
  Ledger,
  RemoteLedger["Service"] & {
    /**
     * Runs a plain, synchronous step on the log and keeps every append it made when the step returns, and none when it throws. The answer is what the step
     * returned. A thrown refusal fails the transaction with it; anything else thrown dies. A step that answers a `Promise` or an `Effect` dies, and keeps nothing.
     * A step may not call the ledger itself: a plain `append` or `transaction` of the same ledger made while a step runs dies, and so does the transaction around it,
     * keeping nothing.
     */
    readonly transaction: <A>(step: Step<A>) => Effect.Effect<A, Refusal | Failure>;
  }
>()("@kalfa/ledger/Ledger") {}
