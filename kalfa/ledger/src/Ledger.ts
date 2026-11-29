/**
 * The Ledger service: append an entry, read a stream back, wait for a stream to grow and list the streams. `RemoteLedger` is the same without a transaction.
 *
 * **Details**
 *
 * There is no append without an id: the writer makes it, so a writer that lost its answer sends the same entry again and gets the first answer. The memory
 * ledger is `@kalfa/ledger/memory` and the laws every provider passes are `@kalfa/ledger/test`.
 */
import { type Array as Arr, Context, type Effect, type Stream } from "effect";
import type { Entry, NewEntry, Placed, Revision } from "./Entry.ts";
import type { EntryId } from "./EntryId.ts";
import type { EmptyTypes, Failure, Refusal } from "./Errors.ts";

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
 * The Ledger as a client reaches it over a connection: append, read, wait and streams, and no transaction. A package's read code asks for this, so it runs the
 * same in the app and in a command. A layer that gives the Ledger gives this too, as the same ledger.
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
    /** Answers a revision past `after` once the stream has grown past it: at once when it already has. It ends only when its caller interrupts it. */
    readonly wait: (stream: string, after: Revision) => Effect.Effect<Revision, Failure>;
    /** The names of the streams that hold an entry and start with `prefix`, each once, in no promised order. */
    readonly streams: (prefix: string) => Stream.Stream<string, Failure>;
  }
>()("@kalfa/ledger/Ledger.RemoteLedger") {}

/**
 * The Ledger: everything the RemoteLedger has.
 *
 * @category services
 */
export class Ledger extends Context.Service<Ledger, RemoteLedger["Service"]>()("@kalfa/ledger/Ledger") {}
