/**
 * The Cloudflare entry point of `@kalfa/ledger`: the Ledger in a Durable Object of its own, and the stub every other object reaches it through.
 *
 * **Details**
 *
 * The app owns the Durable Object class, as Transport's gateway leaves its class to the app. Its class builds `layer`, the full Ledger on the object's own
 * SQLite, and hands the platform what `serve` gives: the four `Calls`, each taking data and answering data. Every other object provides `stub` of that class's
 * namespace, a RemoteLedger with no transaction, so a transaction and every admission run in the Ledger object only (decisions 0076 and 0090). It reaches the
 * platform only through Alchemy (decision 0018), an optional peer: only an app that imports this entry point loads it.
 *
 * A wait never holds anything running in the Ledger object, so the object can sleep: one that is not ready yet is parked, one row, and the next append past
 * it hands a wake to the app's `Waker`, which reaches the reader's object. Each object that holds a stub is a `Reader`, built once with its own name, and its
 * class has a `woken` method that hands what crossed to the reader. A wake is a hint: the stub asks the Ledger object again, and asks at its recheck anyway.
 */
export { type Calls, layer, ROW_LIMIT, serve } from "./LedgerObject.ts";

export { ParkedWaits, Waited } from "./Parked.ts";

export * as Reader from "./Reader.ts";

export { RECHECK, stub } from "./Stub.ts";

export * as Waker from "./Waker.ts";
