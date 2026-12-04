/**
 * The Cloudflare entry point of `@kalfa/ledger`: the Ledger in a Durable Object of its own, and the stub every other object reaches it through.
 *
 * **Details**
 *
 * The package gives the Ledger object's whole class: `LedgerObject(settings, { admissions, waker })` is a class an app extends, exports and binds as a SQLite
 * Durable Object, and its objects answer the four `Calls`, each taking data and answering a promise of data. An app that writes its own class builds
 * `layer`, the full Ledger on the object's own storage, and answers what `serve` gives. Every other object provides `stub` of the class's namespace, a
 * RemoteLedger with no transaction, so a transaction and every admission run in the Ledger object only (decisions 0076 and 0090). It reaches the platform
 * through the platform's own module and types, with nothing of Alchemy (decision 0110).
 *
 * A wait never holds anything running in the Ledger object, so the object can sleep: one that is not ready yet is parked, one row, and the next append past
 * it hands a wake to the app's `Waker`, which reaches the reader's object. Each object that holds a stub is a `Reader`, built once with its own name, and its
 * class has a `woken` method that hands what crossed to the reader. A wake is a hint: the stub asks the Ledger object again, and asks at its recheck anyway.
 */
export {
  type Admissions,
  type Calls,
  layer,
  type LedgerClass,
  LedgerObject,
  type ObjectOptions,
  type ObjectState,
  ROW_LIMIT,
  serve,
  type Storage,
} from "./LedgerObject.ts";

export { ParkedWaits, Waited } from "./Parked.ts";

export * as Reader from "./Reader.ts";

export { RECHECK, stub } from "./Stub.ts";

export * as Waker from "./Waker.ts";
